import type { CanvasToolbarAction } from './canvasToolbarActions'

// Window event the toolbar's share modal (CanvasShareModal) listens for.
export const CANVAS_SHARE_EVENT = 'vide:canvas-share'

const svgProps = { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

export const PIN_ACTION: CanvasToolbarAction = {
  id: 'pin',
  label: 'Pin canvas',
  labelFor: (ctx) => (ctx.pinned ? 'Unpin canvas' : 'Pin canvas'),
  icon: (
    <svg {...svgProps}>
      <path d="M12 17v5M9 3h6l-1 6 3 3v2H7v-2l3-3z" />
    </svg>
  ),
  run: (ctx) => window.api.canvasPin(ctx.canvasId, !ctx.pinned),
}

export const SHARE_ACTION: CanvasToolbarAction = {
  id: 'share',
  label: 'Share on the local network',
  icon: (
    <svg {...svgProps}>
      <circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" />
      <path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4" />
    </svg>
  ),
  run: (ctx) => {
    window.dispatchEvent(new CustomEvent(CANVAS_SHARE_EVENT, { detail: { browserId: ctx.browserId, canvasId: ctx.canvasId } }))
  },
}

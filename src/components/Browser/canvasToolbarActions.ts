import { createElement, type ReactNode } from 'react'
import { PIN_ACTION, SHARE_ACTION } from './canvasShareActions'
import { COMMENTS_ACTION } from './canvasCommentActions'

export interface CanvasToolbarContext {
  canvasId: string
  // The version the tab shows, or null for the latest.
  version: number | null
  url: string
  browserId: string
  // What the shown version is; unknown until the toolbar has fetched the versions.
  kind?: 'page' | 'board' | 'deck'
  // Whether the canvas is pinned (from the toolbar's last fetch).
  pinned?: boolean
}

export interface CanvasToolbarAction {
  id: string
  label: string
  // Overrides label when it depends on state (Pin/Unpin).
  labelFor?: (ctx: CanvasToolbarContext) => string
  icon: ReactNode
  run: (ctx: CanvasToolbarContext) => void | Promise<void>
  visible?: (ctx: CanvasToolbarContext) => boolean
}

// Buttons on the canvas toolbar, right of the version picker. Later features
// (Export, Comments, Share) add their entry here.
export const CANVAS_TOOLBAR_ACTIONS: CanvasToolbarAction[] = []

function exportIcon(extra: ReactNode): ReactNode {
  return createElement(
    'svg',
    { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' },
    createElement('path', { d: 'M8 2v8M5 7l3 3 3-3M3 13h10' }),
    extra
  )
}

async function exportCanvas(ctx: CanvasToolbarContext, format: 'pdf' | 'pptx'): Promise<void> {
  try {
    await window.api.canvasExport(ctx.canvasId, ctx.version, format)
  } catch (err) {
    window.alert(`Could not export: ${err instanceof Error ? err.message : String(err)}`)
  }
}

const isBoardOrDeck = (ctx: CanvasToolbarContext) => ctx.kind === 'board' || ctx.kind === 'deck'

CANVAS_TOOLBAR_ACTIONS.push(
  {
    id: 'export-pdf',
    label: 'Export as PDF',
    icon: exportIcon(null),
    visible: isBoardOrDeck,
    run: (ctx) => exportCanvas(ctx, 'pdf'),
  },
  {
    id: 'export-pptx',
    label: 'Export as PowerPoint',
    icon: exportIcon(createElement('path', { d: 'M12 2.5h2M13 1.5v2' })),
    visible: (ctx) => ctx.kind === 'deck',
    run: (ctx) => exportCanvas(ctx, 'pptx'),
  }
)

CANVAS_TOOLBAR_ACTIONS.push(PIN_ACTION, SHARE_ACTION)

CANVAS_TOOLBAR_ACTIONS.push(COMMENTS_ACTION)

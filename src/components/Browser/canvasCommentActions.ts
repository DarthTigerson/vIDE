import { createElement } from 'react'
import type { CanvasToolbarAction, CanvasToolbarContext } from './canvasToolbarActions'
import { toolbarIcon } from './canvasToolbarIcon'

const MODE = 'vide-comments'

// The tab URL's hash is how comment mode is switched (the page's runtime,
// 40-comments.js, listens for hashchange). A hash-only loadURL is a
// same-document navigation, so the page does not reload. Turning it off sets
// an empty hash ("#"), not no hash: dropping the fragment would reload.
export function commentsUrl(url: string, on: boolean): string {
  const base = url.split('#')[0]
  return `${base}#${on ? MODE : ''}`
}

export function commentsAreOn(url: string): boolean {
  return url.split('#').slice(1).join('#').includes(MODE)
}

export const COMMENTS_ACTION: CanvasToolbarAction = {
  id: 'comments',
  label: 'Comments',
  icon: toolbarIcon(createElement('path', { key: 'p', d: 'M4 5h16v11h-9l-4.5 3.5V16H4z' })),
  active: (ctx: CanvasToolbarContext) => commentsAreOn(ctx.url),
  // Pins need one page: not on a board or deck viewer (a frame opened full size is fine).
  visible: (ctx: CanvasToolbarContext) => (ctx.kind !== 'board' && ctx.kind !== 'deck') || ctx.url.includes('/frames/'),
  run: async (ctx: CanvasToolbarContext) => {
    await window.api.browserViewNavigate(ctx.browserId, commentsUrl(ctx.url, !commentsAreOn(ctx.url)))
  },
}

// The canvas id in a vide-canvas://<id>/... URL (the only extra scheme the
// Browser panel's open path takes), or null for anything else.
export function canvasIdOfUrl(url: string): string | null {
  return /^vide-canvas:\/\/([a-z0-9]{12})(?:[/?#]|$)/.exec(url)?.[1] ?? null
}

export function canvasPageUrl(id: string): string {
  return `vide-canvas://${id}/`
}

// What a browser tab calls a canvas page: the page's own <title> when it has
// one (Electron reports the URL itself for a page without), else the title the
// canvas was published with.
export async function canvasTabTitle(url: string, pageTitle: string): Promise<string> {
  if (isCanvasGalleryUrl(url)) return CANVAS_GALLERY_TITLE
  const id = canvasIdOfUrl(url)
  if (!id || (pageTitle && !pageTitle.startsWith('vide-canvas:'))) return pageTitle
  try {
    const found = (await window.api.canvasList()).find((c) => c.id === id)
    return found?.title || pageTitle
  } catch {
    return pageTitle
  }
}

// vide-canvas://gallery/: the built-in gallery of every canvas. Not a canvas
// (no toolbar, canvasIdOfUrl is null), but a tab of it is titled for what it is.
export const CANVAS_GALLERY_TITLE = 'Canvas Gallery'

export function isCanvasGalleryUrl(url: string): boolean {
  return /^vide-canvas:\/\/gallery(?:[/?#]|$)/.test(url)
}

export function canvasGalleryUrl(projectRoot?: string | null): string {
  return projectRoot ? `vide-canvas://gallery/?repo=${encodeURIComponent(projectRoot)}` : 'vide-canvas://gallery/'
}

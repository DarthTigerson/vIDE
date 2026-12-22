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
  const id = canvasIdOfUrl(url)
  if (!id || (pageTitle && !pageTitle.startsWith('vide-canvas:'))) return pageTitle
  try {
    const found = (await window.api.canvasList()).find((c) => c.id === id)
    return found?.title || pageTitle
  } catch {
    return pageTitle
  }
}

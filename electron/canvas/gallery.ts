import { readFile } from 'fs/promises'
import { basename, join } from 'path'
import { registerCanvasHost, json, type CanvasApiContext } from './api'
import { findVersion, listCanvases, versionKind, latestVersion, type CanvasKind } from './store'

// vide-canvas://gallery/: a built-in page (web/gallery.html) listing every
// canvas by repo. It has no window.api, so it can only read: list.json here and
// the public snapshot route for thumbnails. Pin and delete stay in the palette
// and the canvas toolbar.

export interface GalleryItem {
  id: string
  title: string
  projectRoot: string
  // Folder name of the project, or "No project".
  repo: string
  updated: number
  versionCount: number
  kind: CanvasKind
  frameCount: number
  pinned: boolean
  thumbnail: string
}

export const NO_PROJECT_REPO = 'No project'

export function galleryItems(dataDir: string): GalleryItem[] {
  return listCanvases(dataDir).map((meta) => {
    const latest = findVersion(meta)
    const kind = versionKind(latest)
    const n = latest?.n ?? latestVersion(meta)
    // A board or deck shows its first frame; a page is rendered whole.
    const slug = kind === 'page' ? 'index' : (latest?.frames?.[0]?.slug ?? 'index')
    return {
      id: meta.id,
      title: meta.title,
      projectRoot: meta.projectRoot,
      repo: (meta.projectRoot && basename(meta.projectRoot)) || NO_PROJECT_REPO,
      updated: meta.updated,
      versionCount: meta.versions.length || n,
      kind,
      frameCount: latest?.frames?.length ?? 0,
      pinned: !!meta.pinned,
      thumbnail: `vide-canvas://${meta.id}/_api/snapshot/${n}/${slug}.png`,
    }
  })
}

const HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }

export async function serveGallery(request: Request, ctx: CanvasApiContext): Promise<Response> {
  const { pathname } = new URL(request.url)
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405 })
  if (pathname === '/list.json') return json(galleryItems(ctx.dataDir))
  if (pathname === '/' || pathname === '/index.html') {
    return new Response(await readFile(join(ctx.webDir, 'gallery.html')), {
      headers: { 'Content-Type': 'text/html; charset=utf-8', ...HEADERS },
    })
  }
  return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain', ...HEADERS } })
}

export function registerGalleryHost(): void {
  registerCanvasHost('gallery', serveGallery)
}

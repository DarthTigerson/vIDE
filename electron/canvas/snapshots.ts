import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { join } from 'path'
import { registerCanvasApi, apiError } from './api'
import { canvasDir, findVersion, readMeta, versionKind } from './store'

// Board snapshots: GET /_api/snapshot/<version>/<slug>.png. A version never
// changes, so the PNG is rendered once into v<n>/snapshots/<slug>.png and
// served from there afterwards. Public: board.html shows them as <img>, and
// the Canvas panel's thumbnails read them through canvas:thumbnail.

export type SnapshotRenderer = (url: string, size: { width: number; height: number }) => Promise<Buffer>

// render.ts imports electron, and this file is loaded by node tests: import
// it only when a snapshot is actually rendered.
const electronRenderer: SnapshotRenderer = async (url, { width, height }) => {
  const { renderCanvasPng } = await import('./render')
  return renderCanvasPng(url, { width, height })
}

// One render per file at a time: a board asks for all its frames at once, and
// a reload must not start the same render twice.
const inFlight = new Map<string, Promise<Buffer>>()

export async function snapshotPng(
  dataDir: string, id: string, version: number, slug: string, render: SnapshotRenderer = electronRenderer
): Promise<Buffer | null> {
  const meta = readMeta(dataDir, id)
  const entry = meta && findVersion(meta, version)
  // A page has no frames: its own snapshot is /index.png (the Canvas panel's thumbnail).
  const isPage = !!entry && slug === 'index' && versionKind(entry) === 'page'
  const frame = isPage ? { width: 1280, height: 800 } : entry?.frames?.find((f) => f.slug === slug)
  if (!meta || !frame) return null
  const file = join(canvasDir(dataDir, id), `v${version}`, 'snapshots', `${slug}.png`)
  if (existsSync(file)) return readFileSync(file)
  let pending = inFlight.get(file)
  if (!pending) {
    pending = (async () => {
      const png = await render(isPage ? `vide-canvas://${id}/v${version}/?snapshot=1` : `vide-canvas://${id}/v${version}/frames/${slug}.html?snapshot=1`, { width: frame.width, height: frame.height })
      mkdirSync(join(file, '..'), { recursive: true })
      const tmp = `${file}.tmp`
      writeFileSync(tmp, png)
      renameSync(tmp, file)
      return png
    })().finally(() => inFlight.delete(file))
    inFlight.set(file, pending)
  }
  return pending
}

export function registerSnapshotRoute(render?: SnapshotRenderer): void {
  registerCanvasApi('snapshot', async (request, { dataDir }) => {
    const [versionText, file] = request.path
    const version = Number(versionText)
    const match = /^([a-z0-9-]+)\.png$/.exec(file ?? '')
    if (!Number.isInteger(version) || version < 1 || !match || request.path.length !== 2) return apiError('Not found', 404)
    try {
      const png = await snapshotPng(dataDir, request.id, version, match[1], render)
      if (!png) return apiError('No such frame', 404)
      return new Response(new Uint8Array(png), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'max-age=31536000, immutable' } })
    } catch (err) {
      return apiError(err instanceof Error ? err.message : 'Could not render the snapshot', 500)
    }
  }, { public: true })
}

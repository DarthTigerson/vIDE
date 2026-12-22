import { registerCanvasOp } from './ops'
import { findVersion, isValidCanvasId, latestVersion, readMeta, versionKind } from './store'

const MIN_SIZE = 200
const MAX_SIZE = 2560

function clampSize(value: unknown, fallback: number): number {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return fallback
  return Math.min(MAX_SIZE, Math.max(MIN_SIZE, Math.round(n)))
}

// Where a screenshot of a canvas page is taken from, and how big.
export function screenshotTarget(
  dataDir: string, payload: Record<string, unknown>
): { url: string; width: number; height: number } {
  const id = payload.id
  if (!isValidCanvasId(id)) throw new Error('Invalid canvas id')
  const meta = readMeta(dataDir, id)
  if (!meta) throw new Error(`No canvas ${id}`)
  const asked = payload.version === undefined || payload.version === null ? undefined : Number(payload.version)
  const entry = findVersion(meta, asked)
  if (!entry) throw new Error(`Canvas ${id} has no version ${asked}. Versions kept: ${meta.versions.map((v) => v.n).join(', ')}`)
  const kind = versionKind(entry)
  let path = ''
  let width = 1280
  let height = 800
  if (kind !== 'page') {
    const frames = entry.frames ?? []
    const wanted = payload.frame
    const frame = frames.find((f) => f.slug === wanted || f.name === wanted)
    if (!frame) {
      throw new Error(`Version ${entry.n} is a ${kind}; name a frame: ${frames.map((f) => `"${f.name}" (${f.slug})`).join(', ')}`)
    }
    path = `frames/${frame.slug}.html`
    width = frame.width
    height = frame.height
  }
  const versionPart = entry.n === latestVersion(meta) && asked === undefined ? '' : `v${entry.n}/`
  return {
    url: `vide-canvas://${id}/${versionPart}${path}`,
    width: clampSize(payload.width, width),
    height: clampSize(payload.height, height),
  }
}

// 'screenshot': {id, version?, frame?, width?, height?} -> {png: base64}.
export function registerScreenshotOp(dataDir: string): void {
  registerCanvasOp('screenshot', async (payload) => {
    const target = screenshotTarget(dataDir, payload)
    // Electron-only; features.ts is imported by node tests.
    const { renderCanvasPng } = await import('./render')
    const png = await renderCanvasPng(target.url, { width: target.width, height: target.height, settleMs: 400 })
    return { png: png.toString('base64') }
  })
}

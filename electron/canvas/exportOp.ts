import { registerCanvasOp } from './ops'
import { findVersion, isValidCanvasId, readMeta, versionKind, type CanvasFrame } from './store'
import { buildPptx } from './pptx'

// Export of a board or deck: PDF (every frame one page, via the viewer's
// ?print=1 layout) and PPTX (decks: one rendered image per slide). Electron
// pieces are imported lazily, features.ts is imported by node tests.

export type ExportFormat = 'pdf' | 'pptx'

export interface ExportResult {
  bytes: Uint8Array
  // Suggested file name, with extension.
  name: string
  format: ExportFormat
}

export function isExportFormat(value: unknown): value is ExportFormat {
  return value === 'pdf' || value === 'pptx'
}

// Title -> a safe file name stem.
export function exportFileStem(title: string): string {
  // eslint-disable-next-line no-control-regex
  const stem = title.replace(/[\x00-\x1f/\\:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 80)
  return stem || 'canvas'
}

interface ExportTarget {
  id: string
  title: string
  version: number
  kind: 'board' | 'deck'
  frames: CanvasFrame[]
}

// Checks the request against the canvas: a board or deck version, and pptx
// only for a deck. Throws a message meant for the user or agent.
export function exportTarget(dataDir: string, id: unknown, version: unknown, format: unknown): ExportTarget {
  if (!isValidCanvasId(id)) throw new Error('Invalid canvas id')
  if (!isExportFormat(format)) throw new Error('format must be "pdf" or "pptx"')
  const meta = readMeta(dataDir, id)
  if (!meta) throw new Error(`No canvas with id "${id}". Use canvas_list to see the existing ones.`)
  const asked = version === undefined || version === null ? undefined : Number(version)
  const entry = findVersion(meta, asked)
  if (!entry) throw new Error(`Canvas ${id} has no version ${asked}. Versions kept: ${meta.versions.map((v) => v.n).join(', ')}`)
  const kind = versionKind(entry)
  if (kind === 'page') throw new Error('Only a board or a deck can be exported. A single page can be opened and printed from its tab.')
  if (format === 'pptx' && kind !== 'deck') throw new Error('PowerPoint export is for decks. Export this board as PDF.')
  return { id, title: meta.title, version: entry.n, kind, frames: entry.frames ?? [] }
}

async function renderPdf(target: ExportTarget): Promise<Uint8Array> {
  const { withRenderWindow } = await import('./render')
  const first = target.frames[0]
  const url = `vide-canvas://${target.id}/v${target.version}/?print=1`
  return withRenderWindow(url, { width: first?.width ?? 1280, height: first?.height ?? 720, settleMs: 300, timeoutMs: 30000 }, async (win) => {
    const deadline = Date.now() + 30000
    while (Date.now() < deadline) {
      const ready = await win.webContents.executeJavaScript("document.body && document.body.dataset.ready === '1'", true).catch(() => false)
      if (ready) break
      await new Promise((resolve) => setTimeout(resolve, 150))
    }
    return new Uint8Array(await win.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true }))
  })
}

async function renderPptx(target: ExportTarget): Promise<Uint8Array> {
  const { renderCanvasPng } = await import('./render')
  const slides = []
  for (const frame of target.frames) {
    const png = await renderCanvasPng(`vide-canvas://${target.id}/v${target.version}/frames/${frame.slug}.html`, {
      width: frame.width, height: frame.height, settleMs: 500,
    })
    slides.push({ png: new Uint8Array(png), width: frame.width, height: frame.height, notes: frame.notes, name: frame.name })
  }
  return buildPptx(slides, { title: target.title })
}

export async function exportCanvas(dataDir: string, id: unknown, version: unknown, format: unknown): Promise<ExportResult> {
  const target = exportTarget(dataDir, id, version, format)
  const fmt = format as ExportFormat
  const bytes = fmt === 'pdf' ? await renderPdf(target) : await renderPptx(target)
  return { bytes, name: `${exportFileStem(target.title)}.${fmt}`, format: fmt }
}

// 'export': {id, version?, format} -> {name, base64}. The tool writes the
// file (it confines the path to the session's project).
export function registerExportOp(dataDir: string): void {
  registerCanvasOp('export', async (payload) => {
    const result = await exportCanvas(dataDir, payload.id, payload.version, payload.format)
    return { name: result.name, base64: Buffer.from(result.bytes).toString('base64') }
  })
}

import { extname, join } from 'path'
import { latestVersion, isValidCanvasId, readMeta, canvasDir, realFileInside } from './store'

export const CANVAS_SCHEME = 'vide-canvas'

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.pdf': 'application/pdf',
  '.wasm': 'application/wasm',
}

export function contentTypeFor(file: string): string {
  return CONTENT_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream'
}

export type CanvasTarget =
  | { id: string; kind: 'page'; version: number | 'latest'; rel: string }
  | { id: string; kind: 'asset'; rel: string }
  // vIDE's own files: the page runtime, the board and deck viewers, kits.
  | { id: string; kind: 'vide'; rel: string }
  // The page runtime's calls back into vIDE (canvas/api.ts).
  | { id: string; kind: 'api'; version: number | 'latest'; path: string[] }

// Reserved first path segments a canvas's own files cannot use.
export const VIDE_SEGMENT = '_vide'
export const API_SEGMENT = '_api'

export function canvasUrl(id: string, version?: number): string {
  return `${CANVAS_SCHEME}://${id}/${version === undefined ? '' : `v${version}/`}`
}

// Pure: what a vide-canvas:// URL asks for, or null when it is malformed or
// tries to leave the canvas. Existence is checked by resolveCanvasFile.
//   /            latest page      /v3/           version 3's page
//   /assets/x    shared asset     /v3/assets/x   the same asset, so a page
//                                 can link relatively from either URL
//   /x.css, /v3/x.css   a file next to that version's index.html
//   /frames/a.html  a board or deck frame (a file of that version)
//   /_vide/x     vIDE's own file   /_api/..., /v3/_api/...  runtime calls
export function parseCanvasUrl(raw: string): CanvasTarget | null {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol !== `${CANVAS_SCHEME}:`) return null
  const id = url.hostname
  if (!isValidCanvasId(id)) return null

  let segments: string[]
  try {
    segments = url.pathname.split('/').slice(1).map(decodeURIComponent)
  } catch {
    return null
  }
  // A trailing slash leaves one empty last segment; none elsewhere.
  if (segments[segments.length - 1] === '') segments.pop()
  // eslint-disable-next-line no-control-regex
  if (segments.some((s) => s === '' || s === '.' || s === '..' || /[\\/\x00-\x1f]/.test(s))) return null

  let version: number | 'latest' = 'latest'
  const versionMatch = /^v([1-9]\d{0,8})$/.exec(segments[0] ?? '')
  if (versionMatch) {
    version = Number(versionMatch[1])
    segments = segments.slice(1)
  }
  if (segments[0] === API_SEGMENT) {
    return segments.length > 1 ? { id, kind: 'api', version, path: segments.slice(1) } : null
  }
  if (segments[0] === VIDE_SEGMENT) {
    return segments.length > 1 && version === 'latest' ? { id, kind: 'vide', rel: segments.slice(1).join('/') } : null
  }
  if (segments[0] === 'assets') {
    return segments.length > 1 ? { id, kind: 'asset', rel: segments.slice(1).join('/') } : null
  }
  return { id, kind: 'page', version, rel: segments.length ? segments.join('/') : 'index.html' }
}

// URL -> file on disk plus content type, or null (the handler answers 404).
// Confined to the canvas folder even through symlinks.
export function resolveCanvasFile(dataDir: string, raw: string): { file: string; contentType: string } | null {
  const target = parseCanvasUrl(raw)
  if (!target) return null
  const meta = readMeta(dataDir, target.id)
  if (!meta) return null
  const dir = canvasDir(dataDir, target.id)

  let root: string
  let rel: string
  if (target.kind === 'vide' || target.kind === 'api') return null
  if (target.kind === 'asset') {
    root = join(dir, 'assets')
    rel = target.rel
  } else {
    const version = target.version === 'latest' ? latestVersion(meta) : target.version
    if (!meta.versions.some((v) => v.n === version)) return null
    root = join(dir, `v${version}`)
    rel = target.rel
  }
  const file = realFileInside(root, join(root, ...rel.split('/')))
  return file ? { file, contentType: contentTypeFor(file) } : null
}

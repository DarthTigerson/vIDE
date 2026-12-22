import { basename, extname, join } from 'path'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'fs'
import { randomBytes } from 'crypto'
import { MAX_CANVAS_BYTES, canvasDir, dirSize } from './store'

// vIDE Canvas uploads: files people add on a page, kept at
// canvas/<id>/uploads/<name>, with the content type beside them in
// uploads/.meta/<name>.json (a sanitized name never starts with ".", so the
// folder cannot collide with an upload). Plain fs, shared by the page's
// route (main) and the canvas_files tool (another process): atomic writes,
// nothing cached.

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024
const MAX_NAME_LENGTH = 100
const META_DIR = '.meta'

export interface UploadInfo {
  name: string
  size: number
  type: string
  uploaded: number
}

function uploadsDir(dataDir: string, id: string): string {
  return join(canvasDir(dataDir, id), 'uploads')
}

// A plain file name: no folders, no leading dot, no odd characters.
export function sanitizeUploadName(raw: unknown): string {
  let name = typeof raw === 'string' ? basename(raw.replace(/\\/g, '/')) : ''
  // eslint-disable-next-line no-control-regex
  name = name.replace(/[\x00-\x1f<>:"|?*]/g, '_').replace(/\s+/g, ' ').trim().replace(/^\.+/, '')
  if (name.length > MAX_NAME_LENGTH) {
    const ext = extname(name).slice(0, 16)
    name = name.slice(0, MAX_NAME_LENGTH - ext.length) + ext
  }
  return name || 'file'
}

const TYPE_RE = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*(;\s*[\w-]+=[\w.\-"]+)*$/i

export function safeContentType(raw: unknown): string {
  return typeof raw === 'string' && raw.length <= 120 && TYPE_RE.test(raw.trim()) ? raw.trim().toLowerCase() : 'application/octet-stream'
}

function uniqueName(dir: string, wanted: string): string {
  if (!existsSync(join(dir, wanted))) return wanted
  const ext = extname(wanted)
  const stem = wanted.slice(0, wanted.length - ext.length)
  for (let n = 2; n < 10000; n++) {
    const candidate = `${stem}-${n}${ext}`
    if (!existsSync(join(dir, candidate))) return candidate
  }
  return `${stem}-${randomBytes(4).toString('hex')}${ext}`
}

function writeAtomic(path: string, data: Buffer | string): void {
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  writeFileSync(tmp, data)
  renameSync(tmp, path)
}

export function saveUpload(dataDir: string, id: string, name: unknown, bytes: Buffer, type: unknown): UploadInfo {
  if (bytes.length === 0) throw new Error('The file is empty')
  if (bytes.length > MAX_UPLOAD_BYTES) throw new Error(`The file is ${(bytes.length / 1024 / 1024).toFixed(1)} MB; the limit is ${MAX_UPLOAD_BYTES / 1024 / 1024} MB per file`)
  if (dirSize(canvasDir(dataDir, id)) + bytes.length > MAX_CANVAS_BYTES) {
    throw new Error(`This canvas would pass ${MAX_CANVAS_BYTES / 1024 / 1024} MB in total`)
  }
  const dir = uploadsDir(dataDir, id)
  mkdirSync(join(dir, META_DIR), { recursive: true })
  const finalName = uniqueName(dir, sanitizeUploadName(name))
  const info = { type: safeContentType(type), uploaded: Date.now() }
  writeAtomic(join(dir, finalName), bytes)
  writeAtomic(join(dir, META_DIR, `${finalName}.json`), JSON.stringify(info))
  return { name: finalName, size: bytes.length, ...info }
}

function checkedName(name: unknown): string {
  if (typeof name !== 'string' || sanitizeUploadName(name) !== name) throw new Error('Not a valid file name')
  return name
}

function infoFor(dir: string, name: string): UploadInfo | null {
  try {
    const stat = statSync(join(dir, name))
    if (!stat.isFile()) return null
    let meta: { type?: string; uploaded?: number } = {}
    try {
      meta = JSON.parse(readFileSync(join(dir, META_DIR, `${name}.json`), 'utf-8'))
    } catch {
      /* no sidecar: fall back to the file's own facts */
    }
    return { name, size: stat.size, type: safeContentType(meta.type), uploaded: meta.uploaded ?? Math.floor(stat.mtimeMs) }
  } catch {
    return null
  }
}

// Newest first.
export function listUploads(dataDir: string, id: string): UploadInfo[] {
  const dir = uploadsDir(dataDir, id)
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return []
  }
  return names
    .filter((n) => n !== META_DIR && !n.endsWith('.tmp') && sanitizeUploadName(n) === n)
    .map((n) => infoFor(dir, n))
    .filter((i): i is UploadInfo => i !== null)
    .sort((a, b) => b.uploaded - a.uploaded || (a.name < b.name ? -1 : 1))
}

export function readUpload(dataDir: string, id: string, name: unknown): { info: UploadInfo; bytes: Buffer } | null {
  const valid = checkedName(name)
  const dir = uploadsDir(dataDir, id)
  const info = infoFor(dir, valid)
  if (!info) return null
  try {
    return { info, bytes: readFileSync(join(dir, valid)) }
  } catch {
    return null
  }
}

export function deleteUpload(dataDir: string, id: string, name: unknown): boolean {
  const valid = checkedName(name)
  const dir = uploadsDir(dataDir, id)
  if (!infoFor(dir, valid)) return false
  rmSync(join(dir, valid), { force: true })
  rmSync(join(dir, META_DIR, `${valid}.json`), { force: true })
  return true
}

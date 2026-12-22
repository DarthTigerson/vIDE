import { join, sep, dirname } from 'path'
import { randomInt } from 'crypto'
import {
  existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync,
  appendFileSync, statSync,
} from 'fs'

// vIDE Canvas storage: userData/canvas/<id>/{meta.json, v<n>/index.html, assets/}.
// Plain fs, no electron: the MCP server (a separate process) writes through
// this, main's protocol handler reads through resolve.ts. Every path a caller
// can influence is validated here, and again where it is served.

export const MAX_HTML_BYTES = 2 * 1024 * 1024
export const MAX_ASSET_BYTES = 10 * 1024 * 1024
export const MAX_CANVAS_BYTES = 50 * 1024 * 1024
export const MAX_VERSIONS = 20
export const MAX_CANVASES = 500
const MAX_TITLE_LENGTH = 200
const MAX_ASSET_PATH_LENGTH = 200

export interface CanvasVersion {
  n: number
  created: number
}

export interface CanvasMeta {
  id: string
  title: string
  created: number
  updated: number
  // Project folder the canvas was made in ('' when unknown).
  projectRoot: string
  // Oldest first; the last one is the latest.
  versions: CanvasVersion[]
}

const ID_RE = /^[a-z0-9]{12}$/
const ID_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789'

export function isValidCanvasId(id: unknown): id is string {
  return typeof id === 'string' && ID_RE.test(id)
}

export function canvasRoot(dataDir: string): string {
  return join(dataDir, 'canvas')
}

export function canvasDir(dataDir: string, id: string): string {
  if (!isValidCanvasId(id)) throw new Error(`Invalid canvas id "${String(id)}": expected 12 characters of a-z and 0-9`)
  return join(canvasRoot(dataDir), id)
}

function newId(): string {
  let id = ''
  for (let i = 0; i < 12; i++) id += ID_CHARS[randomInt(ID_CHARS.length)]
  return id
}

// A relative path made of plain segments: no "..", ".", empty segments,
// backslashes, control characters or leading slash.
export function validateRelativePath(rel: unknown): string {
  if (typeof rel !== 'string' || !rel) throw new Error('Path is required')
  if (rel.length > MAX_ASSET_PATH_LENGTH) throw new Error(`Path is longer than ${MAX_ASSET_PATH_LENGTH} characters`)
  // eslint-disable-next-line no-control-regex
  if (rel.startsWith('/') || rel.includes('\\') || /[\x00-\x1f]/.test(rel)) {
    throw new Error(`Path "${rel}" must be relative, like img/logo.png`)
  }
  for (const segment of rel.split('/')) {
    if (segment === '' || segment === '.' || segment === '..') throw new Error(`Path "${rel}" must not contain "..", "." or empty segments`)
  }
  return rel
}

function metaPath(dataDir: string, id: string): string {
  return join(canvasDir(dataDir, id), 'meta.json')
}

export function readMeta(dataDir: string, id: string): CanvasMeta | null {
  try {
    const meta = JSON.parse(readFileSync(metaPath(dataDir, id), 'utf-8')) as CanvasMeta
    return Array.isArray(meta.versions) ? meta : null
  } catch {
    return null
  }
}

function requireMeta(dataDir: string, id: string): CanvasMeta {
  canvasDir(dataDir, id) // throws on an invalid id
  const meta = readMeta(dataDir, id)
  if (!meta) throw new Error(`No canvas with id "${id}". Use canvas_list to see the existing ones.`)
  return meta
}

function writeMeta(dataDir: string, meta: CanvasMeta): void {
  const path = metaPath(dataDir, meta.id)
  const tmp = `${path}.tmp`
  writeFileSync(tmp, JSON.stringify(meta, null, 2))
  renameSync(tmp, path)
}

function dirSize(dir: string): number {
  let total = 0
  let items: string[]
  try {
    items = readdirSync(dir)
  } catch {
    return 0
  }
  for (const item of items) {
    const full = join(dir, item)
    const stat = lstatSync(full)
    total += stat.isDirectory() ? dirSize(full) : stat.size
  }
  return total
}

function listIds(dataDir: string): string[] {
  try {
    return readdirSync(canvasRoot(dataDir)).filter(isValidCanvasId)
  } catch {
    return []
  }
}

export function latestVersion(meta: CanvasMeta): number {
  return meta.versions[meta.versions.length - 1]?.n ?? 0
}

export interface PublishInput {
  title: string
  html: string
  id?: string
  projectRoot?: string
}

// Creates a canvas, or adds a version to the one named by `id`.
export function publishCanvas(dataDir: string, input: PublishInput): { id: string; version: number; created: boolean } {
  const title = String(input.title ?? '').trim().slice(0, MAX_TITLE_LENGTH)
  if (!title) throw new Error('title is required')
  const htmlBytes = Buffer.byteLength(input.html, 'utf-8')
  if (htmlBytes > MAX_HTML_BYTES) {
    throw new Error(`HTML is ${(htmlBytes / 1024 / 1024).toFixed(1)} MB; the limit is ${MAX_HTML_BYTES / 1024 / 1024} MB per version. Move large data or images into assets.`)
  }

  const now = Date.now()
  let meta: CanvasMeta
  let created = false
  if (input.id !== undefined) {
    meta = requireMeta(dataDir, input.id)
  } else {
    if (listIds(dataDir).length >= MAX_CANVASES) {
      throw new Error(`There are already ${MAX_CANVASES} canvases, the maximum. Ask the user to delete some (Action Palette, Delete Canvas) or publish to an existing id.`)
    }
    let id = newId()
    while (existsSync(canvasDir(dataDir, id))) id = newId()
    meta = { id, title, created: now, updated: now, projectRoot: input.projectRoot ?? '', versions: [] }
    created = true
  }

  const dir = canvasDir(dataDir, meta.id)
  if (dirSize(dir) + htmlBytes > MAX_CANVAS_BYTES) {
    throw new Error(`This canvas would pass ${MAX_CANVAS_BYTES / 1024 / 1024} MB in total. Remove large assets or start a new canvas.`)
  }

  const version = latestVersion(meta) + 1
  mkdirSync(join(dir, `v${version}`), { recursive: true })
  writeFileSync(join(dir, `v${version}`, 'index.html'), input.html)
  meta.versions.push({ n: version, created: now })
  meta.title = title
  meta.updated = now
  while (meta.versions.length > MAX_VERSIONS) {
    const dropped = meta.versions.shift()!
    rmSync(join(dir, `v${dropped.n}`), { recursive: true, force: true })
  }
  writeMeta(dataDir, meta)
  return { id: meta.id, version, created }
}

export function listCanvases(dataDir: string, query?: string): CanvasMeta[] {
  const q = query?.trim().toLowerCase()
  const metas: CanvasMeta[] = []
  for (const id of listIds(dataDir)) {
    const meta = readMeta(dataDir, id)
    if (!meta) continue
    if (q && !meta.title.toLowerCase().includes(q) && !meta.id.includes(q)) continue
    metas.push(meta)
  }
  return metas.sort((a, b) => b.updated - a.updated)
}

// Removes a canvas folder. Refuses a bad id before touching the disk.
export function deleteCanvas(dataDir: string, id: string): void {
  rmSync(canvasDir(dataDir, id), { recursive: true, force: true })
}

export function readCanvasHtml(dataDir: string, id: string, version?: number): { html: string; version: number; meta: CanvasMeta } {
  const meta = requireMeta(dataDir, id)
  const n = version ?? latestVersion(meta)
  if (!meta.versions.some((v) => v.n === n)) {
    throw new Error(`Canvas ${id} has no version ${n}. Versions kept: ${meta.versions.map((v) => v.n).join(', ')}`)
  }
  return { html: readFileSync(join(canvasDir(dataDir, id), `v${n}`, 'index.html'), 'utf-8'), version: n, meta }
}

export function canvasVersionExists(dataDir: string, id: string, version: number): boolean {
  return !!readMeta(dataDir, id)?.versions.some((v) => v.n === version)
}

// Writes (or, with `append`, extends) a file under the canvas's assets/.
// Content arrives as base64; each chunk is decoded on its own, so every
// chunk but the last must be a whole number of base64 quads.
export function writeAsset(
  dataDir: string,
  id: string,
  path: string,
  contentBase64: string,
  append: boolean
): { path: string; bytes: number } {
  validateRelativePath(path)
  requireMeta(dataDir, id)
  const b64 = contentBase64.replace(/\s+/g, '')
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64) || b64.length % 4 !== 0) {
    throw new Error('content_base64 is not valid base64 (a chunk must be a multiple of 4 characters; only the last may end with "=")')
  }
  const chunk = Buffer.from(b64, 'base64')

  const dir = canvasDir(dataDir, id)
  const assetsDir = join(dir, 'assets')
  mkdirSync(assetsDir, { recursive: true })
  const target = join(assetsDir, ...path.split('/'))
  mkdirSync(dirname(target), { recursive: true })
  // No symlink anywhere on the way out of assets/.
  const realAssets = realpathSync(assetsDir)
  if (!(realpathSync(dirname(target)) + sep).startsWith(realAssets + sep)) throw new Error(`Path "${path}" escapes the canvas`)
  const existing = lstatOrNull(target)
  if (existing && !existing.isFile()) throw new Error(`Path "${path}" is not a plain file`)

  const previous = append && existing ? existing.size : 0
  if (previous + chunk.length > MAX_ASSET_BYTES) {
    throw new Error(`Asset "${path}" would pass ${MAX_ASSET_BYTES / 1024 / 1024} MB, the limit per asset`)
  }
  const growth = previous + chunk.length - (existing?.size ?? 0)
  if (dirSize(dir) + Math.max(growth, 0) > MAX_CANVAS_BYTES) {
    throw new Error(`This canvas would pass ${MAX_CANVAS_BYTES / 1024 / 1024} MB in total`)
  }
  if (append && existing) appendFileSync(target, chunk)
  else writeFileSync(target, chunk)

  const meta = requireMeta(dataDir, id)
  meta.updated = Date.now()
  writeMeta(dataDir, meta)
  return { path, bytes: previous + chunk.length }
}

function lstatOrNull(path: string) {
  try {
    return lstatSync(path)
  } catch {
    return null
  }
}

// Used by the protocol handler: the file must exist, be a regular file, and
// still be inside `root` once symlinks are resolved.
export function realFileInside(root: string, file: string): string | null {
  try {
    const realRoot = realpathSync(root)
    const real = realpathSync(file)
    if (!real.startsWith(realRoot + sep)) return null
    return statSync(real).isFile() ? real : null
  } catch {
    return null
  }
}

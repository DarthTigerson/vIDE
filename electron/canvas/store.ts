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

export const MAX_VERSION_BYTES = 8 * 1024 * 1024
export const MAX_FRAMES = { board: 12, deck: 60 } as const
const FRAME_SIZE = { board: { width: 1280, height: 800 }, deck: { width: 1280, height: 720 } } as const

// A board shows several pages side by side (options, variants); a deck is a
// slide show. Their pages are frames, stored as v<n>/frames/<slug>.html; the
// version has no index.html of its own, the built-in viewer stands in for it.
export type CanvasKind = 'page' | 'board' | 'deck'

export interface CanvasFrame {
  slug: string
  name: string
  width: number
  height: number
  // Interactive pages get "Try it" instead of "Play" on a board.
  interactive: boolean
  // Speaker notes (decks).
  notes?: string
}

export const MAX_NOTES_LENGTH = 5000

export interface CanvasFrameInput {
  name: string
  html: string
  width?: number
  height?: number
  interactive?: boolean
  notes?: string
}

export interface CanvasVersion {
  n: number
  created: number
  // Absent on canvases from before boards: a page.
  kind?: CanvasKind
  frames?: CanvasFrame[]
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
  pinned?: boolean
  // The session that last published it, when known (comment relay, comments.ts).
  publisher?: { instanceId: string }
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

export function dirSize(dir: string): number {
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
  // A page: exactly one of html or frames.
  html?: string
  frames?: CanvasFrameInput[]
  // With frames: 'board' (the default) or 'deck'.
  kind?: 'board' | 'deck'
  id?: string
  projectRoot?: string
  publisher?: { instanceId: string }
}

export function versionKind(version: CanvasVersion | undefined): CanvasKind {
  return version?.kind ?? 'page'
}

export function findVersion(meta: CanvasMeta, n?: number): CanvasVersion | undefined {
  const wanted = n ?? latestVersion(meta)
  return meta.versions.find((v) => v.n === wanted)
}

function slugify(name: string, taken: Set<string>): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'frame'
  let slug = base
  for (let i = 2; taken.has(slug); i++) slug = `${base}-${i}`
  taken.add(slug)
  return slug
}

function dimension(value: unknown, fallback: number): number {
  const n = Number(value)
  return Number.isInteger(n) && n >= 200 && n <= 4000 ? n : fallback
}

// Frames as stored, plus their files' contents, after checking the limits.
function prepareFrames(frames: CanvasFrameInput[], kind: 'board' | 'deck'): { frames: CanvasFrame[]; files: string[] } {
  if (!Array.isArray(frames) || frames.length === 0) throw new Error('frames must list at least one frame')
  if (frames.length > MAX_FRAMES[kind]) throw new Error(`A ${kind} holds at most ${MAX_FRAMES[kind]} frames; this has ${frames.length}`)
  const taken = new Set<string>()
  const out: CanvasFrame[] = []
  const files: string[] = []
  frames.forEach((frame, i) => {
    const name = String(frame?.name ?? '').trim().slice(0, 80) || `${kind === 'deck' ? 'Slide' : 'Frame'} ${i + 1}`
    if (typeof frame?.html !== 'string' || !frame.html) throw new Error(`Frame "${name}" has no html`)
    if (Buffer.byteLength(frame.html, 'utf-8') > MAX_HTML_BYTES) throw new Error(`Frame "${name}" is over ${MAX_HTML_BYTES / 1024 / 1024} MB`)
    out.push({
      slug: slugify(name, taken),
      name,
      width: dimension(frame.width, FRAME_SIZE[kind].width),
      height: dimension(frame.height, FRAME_SIZE[kind].height),
      interactive: frame.interactive === true,
      ...(typeof frame.notes === 'string' && frame.notes.trim() ? { notes: frame.notes.slice(0, MAX_NOTES_LENGTH) } : {}),
    })
    files.push(frame.html)
  })
  return { frames: out, files }
}

// Creates a canvas, or adds a version to the one named by `id`.
export function publishCanvas(dataDir: string, input: PublishInput): { id: string; version: number; created: boolean } {
  const title = String(input.title ?? '').trim().slice(0, MAX_TITLE_LENGTH)
  if (!title) throw new Error('title is required')
  const hasHtml = typeof input.html === 'string'
  if (hasHtml === (input.frames !== undefined)) throw new Error('Give exactly one of html or frames')
  const kind = hasHtml ? 'page' : (input.kind ?? 'board')
  if (kind !== 'page' && kind !== 'board' && kind !== 'deck') throw new Error('kind must be board or deck')
  const prepared = kind === 'page' ? null : prepareFrames(input.frames!, kind)
  const htmlBytes = prepared
    ? prepared.files.reduce((sum, html) => sum + Buffer.byteLength(html, 'utf-8'), 0)
    : Buffer.byteLength(input.html!, 'utf-8')
  const limit = prepared ? MAX_VERSION_BYTES : MAX_HTML_BYTES
  if (htmlBytes > limit) {
    throw new Error(`HTML is ${(htmlBytes / 1024 / 1024).toFixed(1)} MB; the limit is ${limit / 1024 / 1024} MB per version. Move large data or images into assets.`)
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
  const versionDir = join(dir, `v${version}`)
  mkdirSync(versionDir, { recursive: true })
  if (prepared) {
    mkdirSync(join(versionDir, 'frames'))
    prepared.frames.forEach((frame, i) => writeFileSync(join(versionDir, 'frames', `${frame.slug}.html`), prepared.files[i]))
    meta.versions.push({ n: version, created: now, kind, frames: prepared.frames })
  } else {
    writeFileSync(join(versionDir, 'index.html'), input.html!)
    meta.versions.push({ n: version, created: now })
  }
  meta.title = title
  meta.updated = now
  if (input.publisher?.instanceId) meta.publisher = { instanceId: input.publisher.instanceId }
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
  return metas.sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updated - a.updated)
}

// Pins a canvas to the top of the palette list and the Canvas panel.
export function setPinned(dataDir: string, id: string, pinned: boolean): void {
  const meta = requireMeta(dataDir, id)
  if (!!meta.pinned === pinned) return
  if (pinned) meta.pinned = true
  else delete meta.pinned
  writeMeta(dataDir, meta)
}

// Removes a canvas folder. Refuses a bad id before touching the disk.
export function deleteCanvas(dataDir: string, id: string): void {
  rmSync(canvasDir(dataDir, id), { recursive: true, force: true })
}

// A page's HTML. On a board or deck, give `frame` (a slug or a frame's name).
export function readCanvasHtml(
  dataDir: string, id: string, version?: number, frame?: string
): { html: string; version: number; meta: CanvasMeta; kind: CanvasKind; frame?: CanvasFrame } {
  const meta = requireMeta(dataDir, id)
  const n = version ?? latestVersion(meta)
  const entry = meta.versions.find((v) => v.n === n)
  if (!entry) {
    throw new Error(`Canvas ${id} has no version ${n}. Versions kept: ${meta.versions.map((v) => v.n).join(', ')}`)
  }
  const kind = versionKind(entry)
  const versionDir = join(canvasDir(dataDir, id), `v${n}`)
  if (kind === 'page') return { html: readFileSync(join(versionDir, 'index.html'), 'utf-8'), version: n, meta, kind }
  const frames = entry.frames ?? []
  const found = frames.find((f) => f.slug === frame || f.name === frame)
  if (!found) {
    throw new Error(`Version ${n} of canvas ${id} is a ${kind}; name a frame: ${frames.map((f) => `"${f.name}" (${f.slug})`).join(', ')}`)
  }
  return { html: readFileSync(join(versionDir, 'frames', `${found.slug}.html`), 'utf-8'), version: n, meta, kind, frame: found }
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

export interface TextEdit {
  old_str: string
  new_str: string
}

// Applies edits in order, all or none: each old_str must occur exactly once
// in the text as it stands after the earlier edits.
export function applyEdits(html: string, edits: TextEdit[]): string {
  if (!Array.isArray(edits) || edits.length === 0) throw new Error('edits must list at least one {old_str, new_str}')
  let out = html
  edits.forEach((edit, i) => {
    const label = `Edit ${i + 1}`
    if (typeof edit?.old_str !== 'string' || edit.old_str === '' || typeof edit.new_str !== 'string') {
      throw new Error(`${label}: old_str (non-empty) and new_str are required`)
    }
    const first = out.indexOf(edit.old_str)
    if (first === -1) throw new Error(`${label}: old_str was not found. Nothing was changed.`)
    if (out.indexOf(edit.old_str, first + 1) !== -1) {
      throw new Error(`${label}: old_str occurs more than once; add surrounding text to make it unique. Nothing was changed.`)
    }
    out = out.slice(0, first) + edit.new_str + out.slice(first + edit.old_str.length)
  })
  return out
}

// Publishes the latest version of canvas `id` with `edits` applied: to the
// page, or on a board/deck to the frame `frame` (every other frame is copied).
export function publishEdits(
  dataDir: string,
  input: { id: string; edits: TextEdit[]; frame?: string; title?: string; publisher?: { instanceId: string } }
): { id: string; version: number; created: false } {
  const current = readCanvasHtml(dataDir, input.id, undefined, input.frame)
  const edited = applyEdits(current.html, input.edits)
  const title = input.title?.trim() || current.meta.title
  if (current.kind === 'page') return { ...publishCanvas(dataDir, { title, html: edited, id: input.id, publisher: input.publisher }), created: false }
  const entry = findVersion(current.meta, current.version)!
  const frames: CanvasFrameInput[] = (entry.frames ?? []).map((f) => ({
    name: f.name,
    width: f.width,
    height: f.height,
    interactive: f.interactive,
    notes: f.notes,
    html: f.slug === current.frame!.slug
      ? edited
      : readFileSync(join(canvasDir(dataDir, input.id), `v${current.version}`, 'frames', `${f.slug}.html`), 'utf-8'),
  }))
  return { ...publishCanvas(dataDir, { title, frames, kind: current.kind as 'board' | 'deck', id: input.id, publisher: input.publisher }), created: false }
}

// Publishes a copy of version `n` as the new latest, so history keeps going
// forward instead of rewinding. Returns the new version number.
export function restoreVersion(dataDir: string, id: string, n: number): number {
  const meta = requireMeta(dataDir, id)
  const entry = meta.versions.find((v) => v.n === n)
  if (!entry) throw new Error(`Canvas ${id} has no version ${n}. Versions kept: ${meta.versions.map((v) => v.n).join(', ')}`)
  const versionDir = join(canvasDir(dataDir, id), `v${n}`)
  const kind = versionKind(entry)
  if (kind === 'page') {
    const html = readFileSync(join(versionDir, 'index.html'), 'utf-8')
    return publishCanvas(dataDir, { title: meta.title, html, id }).version
  }
  const frames: CanvasFrameInput[] = (entry.frames ?? []).map((f) => ({
    name: f.name,
    html: readFileSync(join(versionDir, 'frames', `${f.slug}.html`), 'utf-8'),
    width: f.width,
    height: f.height,
    interactive: f.interactive,
    notes: f.notes,
  }))
  return publishCanvas(dataDir, { title: meta.title, frames, kind: kind as 'board' | 'deck', id }).version
}

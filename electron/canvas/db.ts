import { join } from 'path'
import { randomBytes } from 'crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'fs'
import { MAX_CANVAS_BYTES, canvasDir, dirSize } from './store'

// vIDE Canvas page database: per canvas, collections of JSON documents at
// canvas/<id>/db/<collection>.json. Plain fs, no electron: the page's route
// (main) and the canvas_data tool (MCP server process, Bridge) share the
// files, so every operation re-reads and writes atomically (tmp + rename).
// Nothing is cached between calls.

export const MAX_DOC_BYTES = 1024 * 1024
export const MAX_COLLECTION_BYTES = 5 * 1024 * 1024
export const MAX_COLLECTIONS = 50

const COLLECTION_RE = /^[a-zA-Z0-9_-]{1,64}$/
const DOC_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/

export interface DbDoc {
  data: Record<string, unknown>
  created: number
  updated: number
}

export interface DbRow {
  id: string
  data: Record<string, unknown>
  created: number
  updated: number
}

interface CollectionFile {
  docs: Record<string, DbDoc>
}

export type DbOp = '==' | '!=' | '<' | '<=' | '>' | '>=' | 'contains'
export interface DbWhere {
  field: string
  op: DbOp
  value: unknown
}
export interface DbQuery {
  // Shorthand: equality on top-level fields.
  equals?: Record<string, unknown>
  where?: DbWhere[]
  orderBy?: string | { field: string; direction?: 'asc' | 'desc' }
  limit?: number
  offset?: number
}

export type DbWrite =
  | { op: 'set'; collection: string; id?: string; data: Record<string, unknown> }
  | { op: 'update'; collection: string; id: string; data: Record<string, unknown> }
  | { op: 'delete'; collection: string; id: string }

export function validateCollection(name: unknown): string {
  if (typeof name !== 'string' || !COLLECTION_RE.test(name)) {
    throw new Error('Collection names are 1-64 characters of letters, digits, _ and -')
  }
  // "_rev", "_batch" are routes.
  if (name.startsWith('_')) throw new Error('Collection names cannot start with "_"')
  return name
}

export function validateDocId(id: unknown): string {
  if (typeof id !== 'string' || !DOC_ID_RE.test(id)) throw new Error('Document ids are 1-128 characters of letters, digits, _ and -')
  return id
}

function dbDir(dataDir: string, id: string): string {
  return join(canvasDir(dataDir, id), 'db')
}

function collectionPath(dataDir: string, id: string, collection: string): string {
  return join(dbDir(dataDir, id), `${validateCollection(collection)}.json`)
}

function readCollection(dataDir: string, id: string, collection: string): CollectionFile {
  try {
    const parsed = JSON.parse(readFileSync(collectionPath(dataDir, id, collection), 'utf-8')) as CollectionFile
    return parsed && typeof parsed.docs === 'object' && parsed.docs ? parsed : { docs: {} }
  } catch {
    return { docs: {} }
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function listCollections(dataDir: string, id: string): string[] {
  try {
    return readdirSync(dbDir(dataDir, id))
      .filter((n) => n.endsWith('.json'))
      .map((n) => n.slice(0, -5))
      .filter((n) => COLLECTION_RE.test(n))
      .sort()
  } catch {
    return []
  }
}

// Per-collection last-change stamps (file mtime in ms): what onChange polls.
export function dbRevisions(dataDir: string, id: string): Record<string, number> {
  const out: Record<string, number> = {}
  for (const name of listCollections(dataDir, id)) {
    try {
      out[name] = Math.floor(statSync(collectionPath(dataDir, id, name)).mtimeMs)
    } catch {
      /* removed meanwhile */
    }
  }
  return out
}

function row(id: string, doc: DbDoc): DbRow {
  return { id, data: doc.data, created: doc.created, updated: doc.updated }
}

export function dbGet(dataDir: string, id: string, collection: string, docId: string): DbRow | null {
  const doc = readCollection(dataDir, id, collection).docs[validateDocId(docId)]
  return doc ? row(docId, doc) : null
}

function newestFirst(rows: DbRow[]): DbRow[] {
  return rows.sort((a, b) => b.updated - a.updated || b.created - a.created || (a.id < b.id ? -1 : 1))
}

function page<T>(rows: T[], limit?: number, offset?: number): T[] {
  const start = Math.max(0, Math.floor(offset ?? 0))
  const end = limit === undefined ? undefined : start + Math.max(0, Math.floor(limit))
  return rows.slice(start, end)
}

export function dbList(dataDir: string, id: string, collection: string, options: { limit?: number; offset?: number } = {}): { rows: DbRow[]; total: number } {
  const { docs } = readCollection(dataDir, id, collection)
  const all = newestFirst(Object.entries(docs).map(([docId, doc]) => row(docId, doc)))
  return { rows: page(all, options.limit ?? 100, options.offset), total: all.length }
}

function fieldValue(data: Record<string, unknown>, field: string): unknown {
  return data[field]
}

function compare(a: unknown, b: unknown): number {
  if (a === b) return 0
  if (a === undefined || a === null) return -1
  if (b === undefined || b === null) return 1
  if (typeof a === 'number' && typeof b === 'number') return a - b
  return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0
}

function matches(data: Record<string, unknown>, w: DbWhere): boolean {
  const actual = fieldValue(data, w.field)
  switch (w.op) {
    case '==': return JSON.stringify(actual) === JSON.stringify(w.value)
    case '!=': return JSON.stringify(actual) !== JSON.stringify(w.value)
    case '<': return actual !== undefined && actual !== null && compare(actual, w.value) < 0
    case '<=': return actual !== undefined && actual !== null && compare(actual, w.value) <= 0
    case '>': return actual !== undefined && actual !== null && compare(actual, w.value) > 0
    case '>=': return actual !== undefined && actual !== null && compare(actual, w.value) >= 0
    case 'contains':
      if (Array.isArray(actual)) return actual.some((v) => JSON.stringify(v) === JSON.stringify(w.value))
      if (typeof actual === 'string') return typeof w.value === 'string' && actual.toLowerCase().includes(w.value.toLowerCase())
      return false
    default:
      throw new Error(`Unknown operator "${String((w as DbWhere).op)}"`)
  }
}

export function dbQuery(dataDir: string, id: string, collection: string, query: DbQuery = {}): { rows: DbRow[]; total: number } {
  const wheres: DbWhere[] = []
  if (query.equals !== undefined) {
    if (!isPlainObject(query.equals)) throw new Error('equals must be an object')
    for (const [field, value] of Object.entries(query.equals)) wheres.push({ field, op: '==', value })
  }
  if (query.where !== undefined) {
    if (!Array.isArray(query.where)) throw new Error('where must be a list of {field, op, value}')
    for (const w of query.where) {
      if (!isPlainObject(w) || typeof w.field !== 'string') throw new Error('Each where needs a field')
      wheres.push(w as unknown as DbWhere)
    }
  }
  const { docs } = readCollection(dataDir, id, collection)
  let rows = Object.entries(docs).map(([docId, doc]) => row(docId, doc)).filter((r) => wheres.every((w) => matches(r.data, w)))
  if (query.orderBy) {
    const field = typeof query.orderBy === 'string' ? query.orderBy : query.orderBy.field
    const sign = typeof query.orderBy === 'object' && query.orderBy.direction === 'desc' ? -1 : 1
    rows.sort((a, b) => sign * compare(fieldValue(a.data, field), fieldValue(b.data, field)))
  } else {
    rows = newestFirst(rows)
  }
  return { rows: page(rows, query.limit ?? 100, query.offset), total: rows.length }
}

function autoId(existing: Record<string, DbDoc>): string {
  for (;;) {
    const candidate = randomBytes(8).toString('hex')
    if (!(candidate in existing)) return candidate
  }
}

// Applies writes to one in-memory collection; returns the ids written.
function applyWrite(file: CollectionFile, write: DbWrite, now: number): string {
  if (write.op === 'delete') {
    const docId = validateDocId(write.id)
    delete file.docs[docId]
    return docId
  }
  if (!isPlainObject(write.data)) throw new Error('data must be an object')
  if (write.op === 'set') {
    const docId = write.id === undefined || write.id === '' ? autoId(file.docs) : validateDocId(write.id)
    const prior = file.docs[docId]
    file.docs[docId] = { data: write.data, created: prior?.created ?? now, updated: now }
    return docId
  }
  const docId = validateDocId(write.id)
  const prior = file.docs[docId]
  if (!prior) throw new Error(`No document "${docId}" to update`)
  file.docs[docId] = { data: { ...prior.data, ...write.data }, created: prior.created, updated: now }
  return docId
}

function checkSizes(file: CollectionFile, serialized: string): void {
  if (Buffer.byteLength(serialized) > MAX_COLLECTION_BYTES) {
    throw new Error(`This collection would pass ${MAX_COLLECTION_BYTES / 1024 / 1024} MB`)
  }
  for (const [docId, doc] of Object.entries(file.docs)) {
    if (Buffer.byteLength(JSON.stringify(doc.data)) > MAX_DOC_BYTES) {
      throw new Error(`Document "${docId}" is over ${MAX_DOC_BYTES / 1024 / 1024} MB`)
    }
  }
}

function saveCollection(dataDir: string, id: string, collection: string, file: CollectionFile): void {
  const path = collectionPath(dataDir, id, collection)
  const existed = existsSync(path)
  const dir = dbDir(dataDir, id)
  if (!existed && listCollections(dataDir, id).length >= MAX_COLLECTIONS) {
    throw new Error(`A canvas can have ${MAX_COLLECTIONS} collections at most`)
  }
  const serialized = JSON.stringify(file)
  checkSizes(file, serialized)
  const before = existed ? statSync(path).size : 0
  const growth = Buffer.byteLength(serialized) - before
  if (growth > 0 && dirSize(canvasDir(dataDir, id)) + growth > MAX_CANVAS_BYTES) {
    throw new Error(`This canvas would pass ${MAX_CANVAS_BYTES / 1024 / 1024} MB in total`)
  }
  mkdirSync(dir, { recursive: true })
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  writeFileSync(tmp, serialized)
  renameSync(tmp, path)
  if (Object.keys(file.docs).length === 0) rmSync(path, { force: true })
}

// Applies writes grouped by collection; each collection is saved once, and a
// failure in any write leaves that collection untouched. Collections are
// validated and applied before any is saved, so a bad write saves nothing.
export function dbBatch(dataDir: string, id: string, writes: DbWrite[]): string[] {
  if (!Array.isArray(writes) || writes.length === 0) throw new Error('writes must be a non-empty list')
  if (writes.length > 500) throw new Error('A batch takes 500 writes at most')
  const files = new Map<string, CollectionFile>()
  const ids: string[] = []
  const now = Date.now()
  for (const write of writes) {
    if (!isPlainObject(write)) throw new Error('Each write must be an object')
    const collection = validateCollection(write.collection)
    let file = files.get(collection)
    if (!file) {
      file = readCollection(dataDir, id, collection)
      files.set(collection, file)
    }
    if (write.op !== 'set' && write.op !== 'update' && write.op !== 'delete') throw new Error(`Unknown write op "${String((write as { op: unknown }).op)}"`)
    ids.push(applyWrite(file, write, now))
  }
  for (const [collection, file] of files) saveCollection(dataDir, id, collection, file)
  return ids
}

export function dbSet(dataDir: string, id: string, collection: string, docId: string | undefined, data: Record<string, unknown>): DbRow {
  const written = dbBatch(dataDir, id, [{ op: 'set', collection, id: docId, data }])[0]
  return dbGet(dataDir, id, collection, written)!
}

export function dbUpdate(dataDir: string, id: string, collection: string, docId: string, data: Record<string, unknown>): DbRow {
  dbBatch(dataDir, id, [{ op: 'update', collection, id: docId, data }])
  return dbGet(dataDir, id, collection, docId)!
}

export function dbDelete(dataDir: string, id: string, collection: string, docId: string): void {
  dbBatch(dataDir, id, [{ op: 'delete', collection, id: docId }])
}

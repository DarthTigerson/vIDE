import { registerCanvasApi, json, apiError, readJson, type CanvasApiRequest } from './api'
import {
  dbBatch, dbDelete, dbGet, dbList, dbQuery, dbRevisions, dbSet, dbUpdate, type DbQuery, type DbWrite,
} from './db'
import { deleteUpload, listUploads, readUpload, saveUpload } from './files'

// The page's side of vide.db and vide.files (web/runtime/20-db.js, 21-files.js):
// /_api/db/... and /_api/files/...

function bodyObject(request: CanvasApiRequest): Record<string, unknown> {
  const body = readJson(request)
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new Error('Body must be a JSON object')
  return body as Record<string, unknown>
}

function number(value: string | null): number | undefined {
  if (value === null || value === '') return undefined
  const n = Number(value)
  if (!Number.isFinite(n)) throw new Error('limit and offset must be numbers')
  return n
}

// GET db/_rev; GET db/<col>; GET db/<col>/<doc>; POST db/<col> (add);
// POST db/<col>/query; POST db/_batch; PUT|PATCH|DELETE db/<col>/<doc>.
function dbRoute(request: CanvasApiRequest, dataDir: string): Response {
  const { id, method, path } = request
  const [collection, docId] = path
  if (collection === undefined) return apiError('Name a collection: db/<collection>', 404)

  if (collection === '_rev' && method === 'GET') return json({ revisions: dbRevisions(dataDir, id) })
  if (collection === '_batch' && method === 'POST') {
    const body = bodyObject(request)
    const ids = dbBatch(dataDir, id, body.writes as DbWrite[])
    return json({ ids })
  }

  if (docId === undefined) {
    if (method === 'GET') {
      return json(dbList(dataDir, id, collection, { limit: number(request.query.get('limit')), offset: number(request.query.get('offset')) }))
    }
    if (method === 'POST') return json(dbSet(dataDir, id, collection, undefined, bodyObject(request)))
    return apiError('Method not allowed', 405)
  }

  if (docId === 'query' && method === 'POST') return json(dbQuery(dataDir, id, collection, bodyObject(request) as DbQuery))
  if (method === 'GET') {
    const row = dbGet(dataDir, id, collection, docId)
    return row ? json(row) : apiError('No such document', 404)
  }
  if (method === 'PUT') return json(dbSet(dataDir, id, collection, docId, bodyObject(request)))
  if (method === 'PATCH') return json(dbUpdate(dataDir, id, collection, docId, bodyObject(request)))
  if (method === 'DELETE') {
    dbDelete(dataDir, id, collection, docId)
    return json({ ok: true })
  }
  return apiError('Method not allowed', 405)
}

// POST files?name=<n> (raw body); GET files; GET|DELETE files/<name>.
function filesRoute(request: CanvasApiRequest, dataDir: string, contentType: string | null): Response {
  const { id, method, path } = request
  const [name] = path
  if (name === undefined) {
    if (method === 'GET') return json({ files: listUploads(dataDir, id) })
    if (method === 'POST') {
      return json(saveUpload(dataDir, id, request.query.get('name'), request.body ?? Buffer.alloc(0), contentType))
    }
    return apiError('Method not allowed', 405)
  }
  if (method === 'GET') {
    const file = readUpload(dataDir, id, name)
    if (!file) return apiError('No such file', 404)
    const headers: Record<string, string> = {
      'Content-Type': file.info.type,
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(file.info.name)}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    }
    // An uploaded page or SVG must not run script with the canvas's powers.
    if (/^(text\/html|application\/xhtml|image\/svg)/.test(file.info.type)) headers['Content-Security-Policy'] = 'sandbox'
    return new Response(new Uint8Array(file.bytes), { headers })
  }
  if (method === 'DELETE') return deleteUpload(dataDir, id, name) ? json({ ok: true }) : apiError('No such file', 404)
  return apiError('Method not allowed', 405)
}

export function registerDataRoutes(): void {
  registerCanvasApi('db', (request, { dataDir }) => dbRoute(request, dataDir))
  // The content type of an upload is the request's own header, which the
  // handler is not given: the runtime passes it as ?type= as well.
  registerCanvasApi('files', (request, { dataDir }) => filesRoute(request, dataDir, request.query.get('type') ?? request.headers.get('Content-Type')))
}

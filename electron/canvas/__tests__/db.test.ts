import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync, readdirSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { serveCanvasRequest } from '../protocol'
import { publishCanvas, canvasDir } from '../store'
import { registerCanvasFeatures } from '../features'
import { dbBatch, dbDelete, dbGet, dbList, dbQuery, dbRevisions, dbSet, dbUpdate, MAX_COLLECTIONS } from '../db'
import { buildCanvasTools } from '../../mcp/canvasTools'

const webDir = join(__dirname, '..', 'web')
let dataDir: string
let id: string
const ctx = () => ({ dataDir, webDir })

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'canvas-db-'))
  registerCanvasFeatures(ctx())
  id = publishCanvas(dataDir, { title: 'A', html: 'x' }).id
})
afterEach(() => rmSync(dataDir, { recursive: true, force: true }))

describe('db store', () => {
  it('sets, gets, updates and deletes documents', () => {
    const row = dbSet(dataDir, id, 'todos', 'a', { text: 'one', done: false })
    expect(row).toMatchObject({ id: 'a', data: { text: 'one', done: false } })
    expect(dbUpdate(dataDir, id, 'todos', 'a', { done: true }).data).toEqual({ text: 'one', done: true })
    expect(dbGet(dataDir, id, 'todos', 'a')?.created).toBe(row.created)
    dbDelete(dataDir, id, 'todos', 'a')
    expect(dbGet(dataDir, id, 'todos', 'a')).toBeNull()
    expect(readdirSync(join(canvasDir(dataDir, id), 'db'))).toEqual([])
  })

  it('makes an id when none is given and rejects bad names', () => {
    expect(dbSet(dataDir, id, 'c', undefined, { n: 1 }).id).toMatch(/^[a-f0-9]{16}$/)
    expect(() => dbSet(dataDir, id, '../x', 'a', {})).toThrow(/Collection names/)
    expect(() => dbSet(dataDir, id, '_rev', 'a', {})).toThrow(/cannot start/)
    expect(() => dbSet(dataDir, id, 'c', 'a/b', {})).toThrow(/Document ids/)
    expect(() => dbUpdate(dataDir, id, 'c', 'missing', {})).toThrow(/No document/)
  })

  it('lists newest first with limit and offset', async () => {
    dbSet(dataDir, id, 'c', 'a', { n: 1 })
    await new Promise((r) => setTimeout(r, 5))
    dbSet(dataDir, id, 'c', 'b', { n: 2 })
    await new Promise((r) => setTimeout(r, 5))
    dbSet(dataDir, id, 'c', 'c', { n: 3 })
    expect(dbList(dataDir, id, 'c').rows.map((r) => r.id)).toEqual(['c', 'b', 'a'])
    expect(dbList(dataDir, id, 'c', { limit: 1, offset: 1 })).toMatchObject({ total: 3, rows: [{ id: 'b' }] })
  })

  it('queries with equals, where, orderBy and limit', () => {
    dbSet(dataDir, id, 'c', 'a', { n: 3, tag: 'x', tags: ['p', 'q'], text: 'Hello World' })
    dbSet(dataDir, id, 'c', 'b', { n: 1, tag: 'y', tags: ['q'], text: 'bye' })
    dbSet(dataDir, id, 'c', 'c', { n: 2, tag: 'x', tags: [], text: 'hello again' })
    const ids = (q: object) => dbQuery(dataDir, id, 'c', q).rows.map((r) => r.id)
    expect(ids({ equals: { tag: 'x' }, orderBy: 'n' })).toEqual(['c', 'a'])
    expect(ids({ where: [{ field: 'n', op: '>=', value: 2 }], orderBy: { field: 'n', direction: 'desc' } })).toEqual(['a', 'c'])
    expect(ids({ where: [{ field: 'tags', op: 'contains', value: 'p' }] })).toEqual(['a'])
    expect(ids({ where: [{ field: 'text', op: 'contains', value: 'HELLO' }], orderBy: 'n' })).toEqual(['c', 'a'])
    expect(ids({ where: [{ field: 'tag', op: '!=', value: 'x' }] })).toEqual(['b'])
    expect(ids({ orderBy: 'n', limit: 2 })).toEqual(['b', 'c'])
  })

  it('applies a batch together, or not at all', () => {
    dbSet(dataDir, id, 'c', 'a', { n: 1 })
    dbBatch(dataDir, id, [
      { op: 'set', collection: 'c', id: 'b', data: { n: 2 } },
      { op: 'update', collection: 'c', id: 'a', data: { n: 9 } },
      { op: 'set', collection: 'd', id: 'z', data: {} },
    ])
    expect(dbGet(dataDir, id, 'c', 'a')?.data).toEqual({ n: 9 })
    expect(dbGet(dataDir, id, 'd', 'z')).not.toBeNull()
    expect(() =>
      dbBatch(dataDir, id, [{ op: 'set', collection: 'c', id: 'new', data: {} }, { op: 'update', collection: 'c', id: 'nope', data: {} }])
    ).toThrow()
    expect(dbGet(dataDir, id, 'c', 'new')).toBeNull()
  })

  it('enforces size and collection limits', () => {
    expect(() => dbSet(dataDir, id, 'c', 'big', { s: 'x'.repeat(1024 * 1024) })).toThrow(/MB/)
    for (let i = 0; i < MAX_COLLECTIONS; i++) dbSet(dataDir, id, `c${i}`, 'a', {})
    expect(() => dbSet(dataDir, id, 'one-more', 'a', {})).toThrow(/50 collections/)
    expect(dbRevisions(dataDir, id)).toHaveProperty('c0')
  })
})

describe('/_api/db', () => {
  const call = (path: string, method = 'GET', body?: unknown) =>
    serveCanvasRequest(
      new Request(`vide-canvas://${id}/_api/db/${path}`, {
        method,
        headers: { Origin: `vide-canvas://${id}`, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      ctx()
    )

  it('serves the whole page-facing surface', async () => {
    expect((await (await call('todos/a', 'PUT', { t: 1 })).json()).id).toBe('a')
    const added = await (await call('todos', 'POST', { t: 2 })).json()
    expect(added.id).toHaveLength(16)
    expect((await (await call('todos/a', 'PATCH', { done: true })).json()).data).toEqual({ t: 1, done: true })
    expect((await (await call('todos/a')).json()).data.t).toBe(1)
    expect((await call('todos/nope')).status).toBe(404)
    expect((await (await call('todos?limit=1')).json())).toMatchObject({ total: 2 })
    expect((await (await call('todos/query', 'POST', { equals: { t: 2 } })).json()).rows).toHaveLength(1)
    expect((await (await call('_batch', 'POST', { writes: [{ op: 'delete', collection: 'todos', id: 'a' }] })).json()).ids).toEqual(['a'])
    expect((await (await call('_rev')).json()).revisions).toHaveProperty('todos')
    expect((await call('todos/a', 'PUT', [1])).status).toBe(400)
  })

  it('refuses another origin', async () => {
    const res = await serveCanvasRequest(new Request(`vide-canvas://${id}/_api/db/todos`, { headers: { Origin: 'vide-canvas://zzzzzzzzzzzz' } }), ctx())
    expect(res.status).toBe(403)
  })
})

describe('canvas_data tool', () => {
  const run = async (args: Record<string, unknown>) => {
    const tool = buildCanvasTools(dataDir, null).find((t) => t.name === 'canvas_data')!
    return tool.handler({ id, ...args })
  }

  it('reads and writes the same rows the page sees', async () => {
    expect(await run({ action: 'set', collection: 'c', doc_id: 'a', data: { n: 1 } })).toContain('Saved a')
    expect(await run({ action: 'update', collection: 'c', doc_id: 'a', data: { m: 2 } })).toContain('Updated a')
    expect(await run({ action: 'collections' })).toBe('c')
    expect(await run({ action: 'list', collection: 'c' })).toContain('{"n":1,"m":2}')
    expect(await run({ action: 'query', collection: 'c', query: { equals: { n: 1 } } })).toContain('a  updated')
    expect(await run({ action: 'get', collection: 'c', doc_id: 'a' })).toContain('"m": 2')
    expect(await run({ action: 'batch', writes: [{ op: 'delete', collection: 'c', id: 'a' }] })).toContain('1 write')
    expect(await run({ action: 'list', collection: 'c' })).toBe('No documents.')
  })

  it('refuses an unknown canvas', async () => {
    await expect(run({ id: 'zzzzzzzzzzzz', action: 'collections' })).rejects.toThrow(/No canvas/)
  })
})

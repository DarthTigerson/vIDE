import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { serveCanvasRequest } from '../protocol'
import { publishCanvas } from '../store'
import { registerCanvasFeatures } from '../features'
import { MAX_UPLOAD_BYTES, deleteUpload, listUploads, readUpload, sanitizeUploadName, saveUpload } from '../files'
import { buildCanvasTools } from '../../mcp/canvasTools'

const webDir = join(__dirname, '..', 'web')
let dataDir: string
let id: string
const ctx = () => ({ dataDir, webDir })

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'canvas-files-'))
  registerCanvasFeatures(ctx())
  id = publishCanvas(dataDir, { title: 'A', html: 'x' }).id
})
afterEach(() => rmSync(dataDir, { recursive: true, force: true }))

describe('upload store', () => {
  it('sanitizes names', () => {
    expect(sanitizeUploadName('../../etc/passwd')).toBe('passwd')
    expect(sanitizeUploadName('C:\\dir\\my file?.txt')).toBe('my file_.txt')
    expect(sanitizeUploadName('.hidden')).toBe('hidden')
    expect(sanitizeUploadName('..')).toBe('file')
    expect(sanitizeUploadName(undefined)).toBe('file')
    expect(sanitizeUploadName('a'.repeat(300) + '.png')).toHaveLength(100)
  })

  it('saves, lists, reads, deletes, and keeps names unique', () => {
    const a = saveUpload(dataDir, id, 'note.txt', Buffer.from('one'), 'text/plain')
    const b = saveUpload(dataDir, id, 'note.txt', Buffer.from('two'), 'text/plain')
    expect([a.name, b.name]).toEqual(['note.txt', 'note-2.txt'])
    expect(listUploads(dataDir, id).map((f) => f.name).sort()).toEqual(['note-2.txt', 'note.txt'])
    expect(readUpload(dataDir, id, 'note-2.txt')?.bytes.toString()).toBe('two')
    expect(readUpload(dataDir, id, 'nope')).toBeNull()
    expect(deleteUpload(dataDir, id, 'note.txt')).toBe(true)
    expect(deleteUpload(dataDir, id, 'note.txt')).toBe(false)
    expect(() => readUpload(dataDir, id, '../meta.json')).toThrow(/valid file name/)
  })

  it('falls back to octet-stream for odd types and limits size', () => {
    expect(saveUpload(dataDir, id, 'x', Buffer.from('a'), 'not a type').type).toBe('application/octet-stream')
    expect(() => saveUpload(dataDir, id, 'big', Buffer.alloc(MAX_UPLOAD_BYTES + 1), 'text/plain')).toThrow(/limit/)
    expect(() => saveUpload(dataDir, id, 'empty', Buffer.alloc(0), 'text/plain')).toThrow(/empty/)
  })
})

describe('/_api/files', () => {
  const call = (path: string, init: RequestInit = {}) =>
    serveCanvasRequest(new Request(`vide-canvas://${id}/_api/files${path}`, { ...init, headers: { Origin: `vide-canvas://${id}` } }), ctx())

  it('uploads, lists, serves inline and deletes', async () => {
    const up = await (await call('?name=hi.html&type=text%2Fhtml', { method: 'POST', body: '<b>hi</b>' })).json()
    expect(up).toMatchObject({ name: 'hi.html', size: 9, type: 'text/html' })
    expect((await (await call('')).json()).files).toHaveLength(1)
    const served = await call('/hi.html')
    expect(await served.text()).toBe('<b>hi</b>')
    expect(served.headers.get('Content-Type')).toBe('text/html')
    expect(served.headers.get('Content-Disposition')).toMatch(/^inline/)
    expect(served.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(served.headers.get('Content-Security-Policy')).toBe('sandbox')
    expect((await call('/hi.html', { method: 'DELETE' })).status).toBe(200)
    expect((await call('/hi.html')).status).toBe(404)
  })

  it('refuses a path that is not a plain name', async () => {
    expect((await call('/..%2Fmeta.json')).status).toBeGreaterThanOrEqual(400)
  })
})

describe('canvas_files tool', () => {
  const run = async (args: Record<string, unknown>) => {
    const tool = buildCanvasTools(dataDir, null).find((t) => t.name === 'canvas_files')!
    return tool.handler({ id, ...args })
  }

  it('lists, reads text, returns images, and gives metadata for the rest', async () => {
    saveUpload(dataDir, id, 'a.txt', Buffer.from('hello'), 'text/plain; charset=utf-8')
    saveUpload(dataDir, id, 'p.png', Buffer.from([1, 2, 3]), 'image/png')
    saveUpload(dataDir, id, 'z.zip', Buffer.from('zip'), 'application/zip')
    expect(await run({ action: 'list' })).toContain('a.txt')
    expect(await run({ action: 'read', name: 'a.txt' })).toContain('hello')
    expect(await run({ action: 'read', name: 'p.png' })).toMatchObject({ image: { data: 'AQID', mimeType: 'image/png' } })
    expect(await run({ action: 'read', name: 'z.zip' })).toContain('contents not shown')
    await expect(run({ action: 'read', name: 'nope' })).rejects.toThrow(/No uploaded file/)
  })
})

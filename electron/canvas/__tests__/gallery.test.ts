import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { publishCanvas, setPinned, listCanvases } from '../store'
import { galleryItems } from '../gallery'
import { serveCanvasRequest } from '../protocol'
import { registerCanvasFeatures } from '../features'

const webDir = join(__dirname, '..', 'web')
let dataDir: string
const ctx = () => ({ dataDir, webDir })

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'canvas-gallery-'))
  registerCanvasFeatures(ctx())
})
afterEach(() => rmSync(dataDir, { recursive: true, force: true }))

describe('setPinned', () => {
  it('lists pinned canvases first, newest first within each group, and unpins', () => {
    const a = publishCanvas(dataDir, { title: 'A', html: 'a' }).id
    const b = publishCanvas(dataDir, { title: 'B', html: 'b' }).id
    expect(listCanvases(dataDir).map((m) => m.id)).toEqual([b, a])
    setPinned(dataDir, a, true)
    expect(listCanvases(dataDir).map((m) => m.id)).toEqual([a, b])
    expect(listCanvases(dataDir)[0].pinned).toBe(true)
    setPinned(dataDir, a, false)
    expect(listCanvases(dataDir).map((m) => m.id)).toEqual([b, a])
    expect(listCanvases(dataDir)[1].pinned).toBeUndefined()
  })

  it('rejects an unknown canvas', () => {
    expect(() => setPinned(dataDir, 'aaaaaaaaaaaa', true)).toThrow(/No canvas/)
  })
})

describe('gallery', () => {
  it('describes each canvas: repo, kind, frames, pin, thumbnail', () => {
    const page = publishCanvas(dataDir, { title: 'Page', html: 'p', projectRoot: '/work/shop' }).id
    publishCanvas(dataDir, { id: page, title: 'Page', html: 'p2' })
    const board = publishCanvas(dataDir, { title: 'Board', projectRoot: '/work/shop', frames: [{ name: 'Option A', html: 'a' }, { name: 'B', html: 'b' }] }).id
    const loose = publishCanvas(dataDir, { title: 'Loose', html: 'l' }).id
    setPinned(dataDir, loose, true)
    const items = galleryItems(dataDir)
    expect(items[0].id).toBe(loose)
    const byId = Object.fromEntries(items.map((i) => [i.id, i]))
    expect(byId[loose]).toMatchObject({ repo: 'No project', pinned: true, kind: 'page', frameCount: 0 })
    expect(byId[page]).toMatchObject({ repo: 'shop', projectRoot: '/work/shop', versionCount: 2, kind: 'page', pinned: false })
    expect(byId[page].thumbnail).toBe(`vide-canvas://${page}/_api/snapshot/2/index.png`)
    expect(byId[board]).toMatchObject({ kind: 'board', frameCount: 2 })
    expect(byId[board].thumbnail).toBe(`vide-canvas://${board}/_api/snapshot/1/option-a.png`)
  })

  it('serves the page and list.json from the gallery host, nothing else', async () => {
    publishCanvas(dataDir, { title: 'A', html: 'a' })
    const home = await serveCanvasRequest(new Request('vide-canvas://gallery/'), ctx())
    expect(home.status).toBe(200)
    expect(home.headers.get('Content-Type')).toContain('text/html')
    expect(await home.text()).toContain('Canvas Gallery')
    const list = await serveCanvasRequest(new Request('vide-canvas://gallery/list.json'), ctx())
    expect(await list.json()).toHaveLength(1)
    expect((await serveCanvasRequest(new Request('vide-canvas://gallery/secret'), ctx())).status).toBe(404)
    expect((await serveCanvasRequest(new Request('vide-canvas://gallery/list.json', { method: 'POST', body: 'x' }), ctx())).status).toBe(405)
  })
})

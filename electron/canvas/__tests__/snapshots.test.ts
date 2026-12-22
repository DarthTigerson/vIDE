import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { publishCanvas, canvasDir } from '../store'
import { snapshotPng, registerSnapshotRoute } from '../snapshots'
import { canvasApiRoute } from '../api'

let dataDir: string
let id: string
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47])

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'canvas-snap-'))
  id = publishCanvas(dataDir, {
    title: 'B',
    frames: [{ name: 'Option A', html: '<p>a</p>', width: 600, height: 400 }, { name: 'Option B', html: '<p>b</p>' }],
  }).id
})
afterEach(() => rmSync(dataDir, { recursive: true, force: true }))

describe('page snapshots', () => {
  it('renders a page version whole at 1280x800 as index.png, then caches it', async () => {
    const page = publishCanvas(dataDir, { title: 'P', html: '<p>p</p>' }).id
    const render = vi.fn().mockResolvedValue(PNG)
    expect(await snapshotPng(dataDir, page, 1, 'index', render)).toEqual(PNG)
    expect(await snapshotPng(dataDir, page, 1, 'index', render)).toEqual(PNG)
    expect(render).toHaveBeenCalledTimes(1)
    expect(render).toHaveBeenCalledWith(`vide-canvas://${page}/v1/?snapshot=1`, { width: 1280, height: 800 })
    expect(existsSync(join(canvasDir(dataDir, page), 'v1', 'snapshots', 'index.png'))).toBe(true)
  })

  it('has no index snapshot for a board', async () => {
    const render = vi.fn().mockResolvedValue(PNG)
    expect(await snapshotPng(dataDir, id, 1, 'index', render)).toBeNull()
    expect(render).not.toHaveBeenCalled()
  })
})

describe('snapshotPng', () => {
  it('renders once with the frame size, then serves the cached file', async () => {
    const render = vi.fn().mockResolvedValue(PNG)
    expect(await snapshotPng(dataDir, id, 1, 'option-a', render)).toEqual(PNG)
    expect(await snapshotPng(dataDir, id, 1, 'option-a', render)).toEqual(PNG)
    expect(render).toHaveBeenCalledTimes(1)
    expect(render).toHaveBeenCalledWith(`vide-canvas://${id}/v1/frames/option-a.html?snapshot=1`, { width: 600, height: 400 })
    expect(existsSync(join(canvasDir(dataDir, id), 'v1', 'snapshots', 'option-a.png'))).toBe(true)
  })

  it('shares one render between concurrent requests', async () => {
    const render = vi.fn().mockResolvedValue(PNG)
    await Promise.all([snapshotPng(dataDir, id, 1, 'option-b', render), snapshotPng(dataDir, id, 1, 'option-b', render)])
    expect(render).toHaveBeenCalledTimes(1)
  })

  it('returns null for an unknown version or slug without rendering', async () => {
    const render = vi.fn().mockResolvedValue(PNG)
    expect(await snapshotPng(dataDir, id, 2, 'option-a', render)).toBeNull()
    expect(await snapshotPng(dataDir, id, 1, 'nope', render)).toBeNull()
    expect(render).not.toHaveBeenCalled()
  })
})

describe('snapshot route', () => {
  const ctx = () => ({ dataDir, webDir: '' })
  const req = (path: string[]) => ({ id, version: 'latest' as const, path, method: 'GET', query: new URLSearchParams(), body: null, headers: new Headers() })

  it('serves a PNG, is public, and rejects bad paths', async () => {
    const render = vi.fn().mockResolvedValue(PNG)
    registerSnapshotRoute(render)
    const route = canvasApiRoute('snapshot')!
    expect(route.public).toBe(true)
    const ok = await route.handler(req(['1', 'option-a.png']), ctx())
    expect(ok.status).toBe(200)
    expect(ok.headers.get('Content-Type')).toBe('image/png')
    for (const path of [['1', 'nope.png'], ['9', 'option-a.png'], ['x', 'option-a.png'], ['1', '..%2Fmeta.json'], ['1', 'option-a.png', 'extra'], ['1']]) {
      expect((await route.handler(req(path), ctx())).status).toBe(404)
    }
  })

  it('reports a render failure as 500', async () => {
    registerSnapshotRoute(vi.fn().mockRejectedValue(new Error('boom')))
    const res = await canvasApiRoute('snapshot')!.handler(req(['1', 'option-b.png']), ctx())
    expect(res.status).toBe(500)
  })
})

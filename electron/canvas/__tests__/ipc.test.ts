import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const handlers = vi.hoisted(() => ({} as Record<string, (...args: any[]) => any>))
vi.mock('electron', () => ({ ipcMain: { handle: (c: string, fn: (...a: any[]) => any) => { handlers[c] = fn }, on: (c: string, fn: (...a: any[]) => any) => { handlers[c] = fn } } }))

import { registerCanvasHandlers } from '../ipc'
import { publishCanvas, canvasDir } from '../store'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'canvas-ipc-'))
  registerCanvasHandlers(dir)
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('canvas IPC', () => {
  it('lists canvases newest first with a version count', () => {
    const a = publishCanvas(dir, { title: 'A', html: 'x', projectRoot: '/p' })
    publishCanvas(dir, { title: 'A', html: 'y', id: a.id })
    const items = handlers['canvas:list']({})
    expect(items).toEqual([{ id: a.id, title: 'A', projectRoot: '/p', updated: expect.any(Number), versionCount: 2, pinned: false, kind: 'page', latest: 2, frameCount: 0, firstFrame: null }])
  })

  it('lists the kind, latest version and first frame of boards and decks', () => {
    const b = publishCanvas(dir, { title: 'B', frames: [{ name: 'Option A', html: 'a' }, { name: 'Option B', html: 'b' }] })
    const d = publishCanvas(dir, { title: 'D', kind: 'deck', frames: [{ name: 'Intro', html: 'a' }] })
    const items = handlers['canvas:list']({})
    expect(items.find((i: any) => i.id === b.id)).toMatchObject({ kind: 'board', latest: 1, frameCount: 2, firstFrame: 'option-a' })
    expect(items.find((i: any) => i.id === d.id)).toMatchObject({ kind: 'deck', frameCount: 1, firstFrame: 'intro' })
  })

  it('deletes by id and refuses a bad one', () => {
    const a = publishCanvas(dir, { title: 'A', html: 'x' })
    expect(() => handlers['canvas:delete']({}, '../x')).toThrow(/Invalid canvas id/)
    expect(existsSync(canvasDir(dir, a.id))).toBe(true)
    handlers['canvas:delete']({}, a.id)
    expect(existsSync(canvasDir(dir, a.id))).toBe(false)
  })

  it('pins and unpins, listing pinned first, and refuses a bad id', async () => {
    const a = publishCanvas(dir, { title: 'A', html: 'x' })
    // B strictly newer, so the unpinned order is not a same-millisecond tie.
    await new Promise((r) => setTimeout(r, 5))
    publishCanvas(dir, { title: 'B', html: 'x' })
    handlers['canvas:pin']({}, a.id, true)
    expect(handlers['canvas:list']({}).map((i: any) => [i.title, i.pinned])).toEqual([['A', true], ['B', false]])
    expect(handlers['canvas:versions']({}, a.id).pinned).toBe(true)
    handlers['canvas:pin']({}, a.id, false)
    expect(handlers['canvas:list']({})[0].title).toBe('B')
    expect(() => handlers['canvas:pin']({}, '../x', true)).toThrow(/Invalid canvas id/)
  })

  it('shares and unshares, and deleting a canvas stops its share', async () => {
    const { registerCanvasFeatures } = await import('../features')
    registerCanvasFeatures({ dataDir: dir, webDir: join(__dirname, '..', 'web') })
    const a = publishCanvas(dir, { title: 'A', html: 'x' })
    const share = await handlers['canvas:share']({}, a.id)
    expect(share.url).toContain('/c/')
    expect((await handlers['canvas:shares']({})).map((s: any) => s.id)).toEqual([a.id])
    await handlers['canvas:unshare']({}, a.id)
    expect(handlers['canvas:shares']({})).toEqual([])
    await handlers['canvas:share']({}, a.id)
    handlers['canvas:delete']({}, a.id)
    expect(handlers['canvas:shares']({})).toEqual([])
    expect(() => handlers['canvas:share']({}, '../x')).toThrow(/Invalid canvas id/)
  })

  it('lists versions newest first and restores one', () => {
    const a = publishCanvas(dir, { title: 'A', html: 'x' })
    publishCanvas(dir, { title: 'A2', html: 'y', id: a.id })
    const info = handlers['canvas:versions']({}, a.id)
    expect(info).toMatchObject({ title: 'A2', latest: 2 })
    expect(info.versions.map((v: any) => [v.n, v.kind, v.frameCount])).toEqual([[2, 'page', 0], [1, 'page', 0]])
    expect(handlers['canvas:versions']({}, 'aaaaaaaaaaaa')).toBeNull()
    expect(() => handlers['canvas:versions']({}, '../x')).toThrow(/Invalid canvas id/)
    expect(handlers['canvas:restore']({}, a.id, 1)).toBe(3)
    expect(() => handlers['canvas:restore']({}, a.id, 'x')).toThrow(/Invalid version/)
  })

  it('resets permissions for one canvas or all', async () => {
    const { rememberPermission, readPermissions } = await import('../permissions')
    const a = publishCanvas(dir, { title: 'A', html: 'x' })
    const b = publishCanvas(dir, { title: 'B', html: 'x' })
    rememberPermission(dir, a.id, 'ask', 'allow')
    rememberPermission(dir, b.id, 'ask', 'allow')
    expect(() => handlers['canvas:resetPermissions']({}, '../x')).toThrow(/Invalid canvas id/)
    handlers['canvas:resetPermissions']({}, a.id)
    expect(readPermissions(dir, a.id)).toEqual({})
    expect(readPermissions(dir, b.id).ask).toBe('allow')
    handlers['canvas:resetPermissions']({})
    expect(readPermissions(dir, b.id)).toEqual({})
  })
})

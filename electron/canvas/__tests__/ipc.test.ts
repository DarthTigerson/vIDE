import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const handlers = vi.hoisted(() => ({} as Record<string, (...args: any[]) => any>))
vi.mock('electron', () => ({ ipcMain: { handle: (c: string, fn: (...a: any[]) => any) => { handlers[c] = fn } } }))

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
    expect(items).toEqual([{ id: a.id, title: 'A', projectRoot: '/p', updated: expect.any(Number), versionCount: 2 }])
  })

  it('deletes by id and refuses a bad one', () => {
    const a = publishCanvas(dir, { title: 'A', html: 'x' })
    expect(() => handlers['canvas:delete']({}, '../x')).toThrow(/Invalid canvas id/)
    expect(existsSync(canvasDir(dir, a.id))).toBe(true)
    handlers['canvas:delete']({}, a.id)
    expect(existsSync(canvasDir(dir, a.id))).toBe(false)
  })
})

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { buildCanvasTools } from '../canvasTools'
import { publishCanvas, readCanvasHtml } from '../../canvas/store'
import { screenshotTarget } from '../../canvas/screenshotOp'
import type { CanvasMainClient } from '../../canvas/ops'
import type { McpToolDef } from '../protocol'

let dataDir: string
const build = (main: CanvasMainClient | null = null) =>
  Object.fromEntries(buildCanvasTools(dataDir, null, { cwd: dataDir, main }).map((t) => [t.name, t])) as Record<string, McpToolDef>

beforeEach(() => { dataDir = mkdtempSync(join(tmpdir(), 'canvas-vt-')) })
afterEach(() => rmSync(dataDir, { recursive: true, force: true }))

describe('canvas_versions and canvas_restore', () => {
  it('lists versions newest first and restores one', async () => {
    const a = publishCanvas(dataDir, { title: 'A', html: 'one' })
    publishCanvas(dataDir, { title: 'A', html: 'two', id: a.id })
    const tools = build()
    const list = (await tools.canvas_versions.handler({ id: a.id })) as string
    expect(list.indexOf('v2 (latest)')).toBeGreaterThan(-1)
    expect(list.indexOf('v2')).toBeLessThan(list.indexOf('v1'))
    const out = (await tools.canvas_restore.handler({ id: a.id, version: 1 })) as string
    expect(out).toContain('version 3')
    expect(readCanvasHtml(dataDir, a.id).html).toBe('one')
    await expect(tools.canvas_restore.handler({ id: a.id, version: 9 })).rejects.toThrow(/no version 9/)
  })
})

describe('canvas_screenshot', () => {
  it('returns an image from main', async () => {
    const a = publishCanvas(dataDir, { title: 'A', html: 'one' })
    const call = vi.fn<CanvasMainClient['call']>().mockResolvedValue({ png: 'QUJD' })
    const result = (await build({ call }).canvas_screenshot.handler({ id: a.id, version: 1, width: 900 })) as any
    expect(call).toHaveBeenCalledWith('screenshot', { id: a.id, version: 1, width: 900 })
    expect(result.image).toEqual({ data: 'QUJD', mimeType: 'image/png' })
    expect(result.text).toContain(a.id)
  })

  it('says so without a vIDE window', async () => {
    const a = publishCanvas(dataDir, { title: 'A', html: 'one' })
    expect(await build().canvas_screenshot.handler({ id: a.id })).toMatch(/vIDE window/)
  })
})

describe('screenshotTarget', () => {
  it('builds urls and clamps sizes', () => {
    const a = publishCanvas(dataDir, { title: 'A', html: 'one' })
    publishCanvas(dataDir, { title: 'A', html: 'two', id: a.id })
    expect(screenshotTarget(dataDir, { id: a.id })).toEqual({ url: `vide-canvas://${a.id}/`, width: 1280, height: 800 })
    expect(screenshotTarget(dataDir, { id: a.id, version: 1, width: 99999, height: 5 }))
      .toEqual({ url: `vide-canvas://${a.id}/v1/`, width: 2560, height: 200 })
  })

  it('needs a frame on a board and uses its size', () => {
    const b = publishCanvas(dataDir, { title: 'B', frames: [{ name: 'One', html: 'x', width: 600, height: 400 }] })
    expect(() => screenshotTarget(dataDir, { id: b.id })).toThrow(/name a frame/)
    expect(screenshotTarget(dataDir, { id: b.id, frame: 'one' }))
      .toEqual({ url: `vide-canvas://${b.id}/frames/one.html`, width: 600, height: 400 })
  })
})

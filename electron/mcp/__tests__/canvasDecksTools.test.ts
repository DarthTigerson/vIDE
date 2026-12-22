import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync, readFileSync, existsSync, mkdirSync, symlinkSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { buildCanvasTools } from '../canvasTools'
import { publishCanvas, publishEdits, readMeta, restoreVersion, findVersion } from '../../canvas/store'
import { exportFileStem, exportTarget } from '../../canvas/exportOp'
import type { CanvasMainClient } from '../../canvas/ops'
import type { McpToolDef } from '../protocol'

let dataDir: string
let cwd: string
const build = (main: CanvasMainClient | null = null) =>
  Object.fromEntries(buildCanvasTools(dataDir, null, { cwd, main }).map((t) => [t.name, t])) as Record<string, McpToolDef>

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'canvas-deck-'))
  cwd = mkdtempSync(join(tmpdir(), 'canvas-deck-cwd-'))
})
afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true })
  rmSync(cwd, { recursive: true, force: true })
})

const slides = [
  { name: 'Intro', html: '<h1>Hi</h1>', notes: 'Welcome everyone' },
  { name: 'Plan', html: '<h1>Plan</h1>' },
]

describe('deck notes in the store', () => {
  it('keeps notes, caps them, and carries them through edits and restore', () => {
    const d = publishCanvas(dataDir, { title: 'D', kind: 'deck', frames: [{ ...slides[0], notes: 'x'.repeat(6000) }, slides[1]] })
    const frames = findVersion(readMeta(dataDir, d.id)!, 1)!.frames!
    expect(frames[0].notes).toHaveLength(5000)
    expect(frames[1].notes).toBeUndefined()
    publishEdits(dataDir, { id: d.id, frame: 'Plan', edits: [{ old_str: 'Plan', new_str: 'Roadmap' }] })
    expect(findVersion(readMeta(dataDir, d.id)!, 2)!.frames![0].notes).toHaveLength(5000)
    restoreVersion(dataDir, d.id, 1)
    expect(findVersion(readMeta(dataDir, d.id)!, 3)!.frames![0].notes).toHaveLength(5000)
  })
})

describe('canvas_publish with kind deck', () => {
  it('publishes a 1280x720 deck with notes', async () => {
    const out = (await build().canvas_publish.handler({ title: 'Talk', kind: 'deck', frames: slides })) as string
    expect(out).toContain('Created canvas')
    const meta = readMeta(dataDir, /canvas (\w{12})/.exec(out)![1])!
    const entry = meta.versions[0]
    expect(entry.kind).toBe('deck')
    expect(entry.frames!.map((f) => [f.width, f.height])).toEqual([[1280, 720], [1280, 720]])
    expect(entry.frames![0].notes).toBe('Welcome everyone')
  })

  it('still publishes a board by default and mentions decks in the description', async () => {
    const tools = build()
    await tools.canvas_publish.handler({ title: 'B', frames: slides })
    expect(readMeta(dataDir, readdirOne())!.versions[0].kind).toBe('board')
    expect(tools.canvas_publish.description).toMatch(/kind "deck"/)
  })
})

function readdirOne(): string {
  const { readdirSync } = require('fs') as typeof import('fs')
  return readdirSync(join(dataDir, 'canvas'))[0]
}

describe('canvas_export', () => {
  const b64 = Buffer.from('%PDF-fake').toString('base64')
  const deck = () => publishCanvas(dataDir, { title: 'Talk', kind: 'deck', frames: slides })

  it('writes what main returns inside the working directory', async () => {
    const d = deck()
    const call = vi.fn<CanvasMainClient['call']>().mockResolvedValue({ name: 'Talk.pdf', base64: b64 })
    const out = (await build({ call }).canvas_export.handler({ id: d.id, format: 'pdf', path: 'out/talk.pdf', version: 1 })) as string
    expect(call).toHaveBeenCalledWith('export', { id: d.id, format: 'pdf', version: 1 })
    expect(readFileSync(join(cwd, 'out', 'talk.pdf'), 'utf-8')).toBe('%PDF-fake')
    expect(out).toContain('talk.pdf')
  })

  it('refuses paths outside the project, wrong extensions, symlink escapes and a missing window', async () => {
    const d = deck()
    const call = vi.fn<CanvasMainClient['call']>().mockResolvedValue({ base64: b64 })
    const tools = build({ call })
    await expect(tools.canvas_export.handler({ id: d.id, format: 'pdf', path: '../evil.pdf' })).rejects.toThrow(/outside/)
    await expect(tools.canvas_export.handler({ id: d.id, format: 'pdf', path: '/tmp/evil.pdf' })).rejects.toThrow(/outside/)
    await expect(tools.canvas_export.handler({ id: d.id, format: 'pdf', path: 'x.txt' })).rejects.toThrow(/end in \.pdf/)
    await expect(tools.canvas_export.handler({ id: d.id, format: 'pptx', path: 'x.pdf' })).rejects.toThrow(/end in \.pptx/)
    const outside = mkdtempSync(join(tmpdir(), 'canvas-deck-out-'))
    try {
      symlinkSync(outside, join(cwd, 'link'))
      await expect(tools.canvas_export.handler({ id: d.id, format: 'pdf', path: 'link/x.pdf' })).rejects.toThrow(/outside/)
      expect(existsSync(join(outside, 'x.pdf'))).toBe(false)
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
    expect(call).not.toHaveBeenCalled()
    await expect(build().canvas_export.handler({ id: d.id, format: 'pdf', path: 'a.pdf' })).rejects.toThrow(/vIDE window/)
    mkdirSync(join(cwd, 'ok'))
  })
})

describe('exportTarget', () => {
  it('allows pdf for boards and decks, pptx only for decks, nothing for pages', () => {
    const page = publishCanvas(dataDir, { title: 'P', html: 'x' })
    const board = publishCanvas(dataDir, { title: 'B', frames: slides })
    const deck = publishCanvas(dataDir, { title: 'D', kind: 'deck', frames: slides })
    expect(() => exportTarget(dataDir, page.id, undefined, 'pdf')).toThrow(/board or a deck/)
    expect(exportTarget(dataDir, board.id, undefined, 'pdf').kind).toBe('board')
    expect(() => exportTarget(dataDir, board.id, undefined, 'pptx')).toThrow(/decks/)
    expect(exportTarget(dataDir, deck.id, 1, 'pptx').frames).toHaveLength(2)
    expect(() => exportTarget(dataDir, deck.id, 9, 'pdf')).toThrow(/no version 9/)
    expect(() => exportTarget(dataDir, deck.id, undefined, 'doc')).toThrow(/format/)
  })

  it('makes safe file names', () => {
    expect(exportFileStem('Q3: plan/review?')).toBe('Q3 plan review')
    expect(exportFileStem('...')).toBe('canvas')
  })
})

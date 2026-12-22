import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, symlinkSync, mkdirSync, readFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { buildCanvasTools, CANVAS_INSTRUCTIONS, type CanvasOpener } from '../canvasTools'
import { MAX_HTML_BYTES } from '../../canvas/store'
import type { McpToolDef } from '../protocol'

let dataDir: string
let cwd: string
let opener: ReturnType<typeof vi.fn<CanvasOpener>>
let tools: Record<string, McpToolDef>

function build(open: typeof opener | null = opener) {
  tools = Object.fromEntries(buildCanvasTools(dataDir, open, { cwd }).map((t) => [t.name, t]))
}
const call = async (name: string, args: Record<string, unknown>) => (await tools[name].handler(args)) as string
const idOf = (text: string) => /canvas ([a-z0-9]{12})/.exec(text)![1]

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'canvas-tools-data-'))
  cwd = mkdtempSync(join(tmpdir(), 'canvas-tools-cwd-'))
  opener = vi.fn<CanvasOpener>().mockResolvedValue(undefined)
  build()
})
afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true })
  rmSync(cwd, { recursive: true, force: true })
})

describe('catalog', () => {
  it('exposes the five core tools and short instructions', () => {
    expect(Object.keys(tools).slice(0, 5)).toEqual(['canvas_publish', 'canvas_add_asset', 'canvas_list', 'canvas_read', 'canvas_open'])
    for (const t of Object.values(tools)) expect(t.description.length).toBeGreaterThan(40)
    expect(CANVAS_INSTRUCTIONS).toMatch(/same id/)
  })
})

describe('canvas_publish', () => {
  it('publishes html, reports id, version and URL, and opens it', async () => {
    const out = await call('canvas_publish', { title: 'Hello', html: '<h1>hi</h1>' })
    const id = idOf(out)
    expect(out).toContain('version 1')
    expect(out).toContain(`vide-canvas://${id}/`)
    expect(opener).toHaveBeenCalledWith(`vide-canvas://${id}/`)
    expect(out).toContain('Opened')
  })

  it('publishes a new version with the same id and opens the same URL again', async () => {
    const id = idOf(await call('canvas_publish', { title: 'A', html: 'one' }))
    const out = await call('canvas_publish', { title: 'A', html: 'two', id })
    expect(out).toContain('Updated')
    expect(out).toContain('version 2')
    expect(opener).toHaveBeenCalledTimes(2)
    expect(opener).toHaveBeenLastCalledWith(`vide-canvas://${id}/`)
  })

  it('reads source_path inside the working directory', async () => {
    writeFileSync(join(cwd, 'page.html'), '<p>from file</p>')
    const id = idOf(await call('canvas_publish', { title: 'F', source_path: 'page.html' }))
    expect(await call('canvas_read', { id })).toContain('<p>from file</p>')
  })

  it('refuses both or neither of html and source_path', async () => {
    writeFileSync(join(cwd, 'page.html'), 'x')
    await expect(call('canvas_publish', { title: 'A', html: 'x', source_path: 'page.html' })).rejects.toThrow(/exactly one/)
    await expect(call('canvas_publish', { title: 'A' })).rejects.toThrow(/exactly one/)
  })

  it('refuses source_path outside the working directory, absolute, and via symlink', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'canvas-tools-out-'))
    try {
      writeFileSync(join(outside, 'secret.html'), 'secret')
      symlinkSync(join(outside, 'secret.html'), join(cwd, 'link.html'))
      mkdirSync(join(cwd, 'sub'))
      await expect(call('canvas_publish', { title: 'A', source_path: '../secret.html' })).rejects.toThrow(/outside|does not exist/)
      await expect(call('canvas_publish', { title: 'A', source_path: join(outside, 'secret.html') })).rejects.toThrow(/outside/)
      await expect(call('canvas_publish', { title: 'A', source_path: 'link.html' })).rejects.toThrow(/outside/)
      await expect(call('canvas_publish', { title: 'A', source_path: 'sub' })).rejects.toThrow(/not a file/)
      await expect(call('canvas_publish', { title: 'A', source_path: 'missing.html' })).rejects.toThrow(/does not exist/)
      expect(await call('canvas_list', {})).toBe('No canvases yet.')
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  })

  it('refuses over-limit html and source files, bad ids and unknown ids', async () => {
    await expect(call('canvas_publish', { title: 'A', html: 'x'.repeat(MAX_HTML_BYTES + 1) })).rejects.toThrow(/limit/)
    writeFileSync(join(cwd, 'big.html'), 'x'.repeat(MAX_HTML_BYTES + 1))
    await expect(call('canvas_publish', { title: 'A', source_path: 'big.html' })).rejects.toThrow(/limit/)
    await expect(call('canvas_publish', { title: 'A', html: 'x', id: '../etc' })).rejects.toThrow(/Invalid canvas id/)
    await expect(call('canvas_publish', { title: 'A', html: 'x', id: 'abcdefghij12' })).rejects.toThrow(/No canvas/)
  })

  it('still stores the page and says so when there is no window to open it in', async () => {
    build(null)
    const out = await call('canvas_publish', { title: 'A', html: 'x' })
    expect(out).toMatch(/Not opened/)
    expect(await call('canvas_list', {})).toContain(idOf(out))
  })

  it('reports an opener failure without failing the publish', async () => {
    opener.mockRejectedValue(new Error('socket gone'))
    const out = await call('canvas_publish', { title: 'A', html: 'x' })
    expect(out).toContain('Created')
    expect(out).toContain('socket gone')
  })
})

describe('canvas_add_asset', () => {
  it('stores an asset and returns the URL to use, chunked with append', async () => {
    const id = idOf(await call('canvas_publish', { title: 'A', html: 'x' }))
    const first = await call('canvas_add_asset', { id, path: 'img/a.bin', content_base64: Buffer.from('abcd').toString('base64') })
    expect(first).toContain(`vide-canvas://${id}/assets/img/a.bin`)
    await call('canvas_add_asset', { id, path: 'img/a.bin', content_base64: Buffer.from('efgh').toString('base64'), append: true })
    expect(readFileSync(join(dataDir, 'canvas', id, 'assets', 'img', 'a.bin'), 'utf-8')).toBe('abcdefgh')
  })

  it('refuses bad ids, escaping paths and bad base64', async () => {
    const id = idOf(await call('canvas_publish', { title: 'A', html: 'x' }))
    const b64 = Buffer.from('a').toString('base64')
    await expect(call('canvas_add_asset', { id: '..', path: 'a.png', content_base64: b64 })).rejects.toThrow(/Invalid canvas id/)
    await expect(call('canvas_add_asset', { id, path: '../x.png', content_base64: b64 })).rejects.toThrow(/\.\./)
    await expect(call('canvas_add_asset', { id, path: '/x.png', content_base64: b64 })).rejects.toThrow(/relative/)
    await expect(call('canvas_add_asset', { id, path: 'x.png', content_base64: '***' })).rejects.toThrow(/base64/)
    await expect(call('canvas_add_asset', { id, path: 'x.png' })).rejects.toThrow(/content_base64/)
  })
})

describe('canvas_list, canvas_read, canvas_open', () => {
  it('lists, filters, reads versions and opens', async () => {
    const id = idOf(await call('canvas_publish', { title: 'Sales report', html: 'one' }))
    await call('canvas_publish', { title: 'Sales report', html: 'two', id })
    await call('canvas_publish', { title: 'Snake', html: 'x' })

    const list = await call('canvas_list', { query: 'sales' })
    expect(list).toContain(id)
    expect(list).not.toContain('Snake')
    expect(list).toContain('2 version(s)')
    expect(await call('canvas_list', { query: 'zzz' })).toMatch(/No canvases match/)

    expect(await call('canvas_read', { id })).toContain('two')
    expect(await call('canvas_read', { id, version: 1 })).toContain('one')
    await expect(call('canvas_read', { id, version: 9 })).rejects.toThrow(/no version 9/)
    await expect(call('canvas_read', { id: 'nope' })).rejects.toThrow(/Invalid canvas id/)

    opener.mockClear()
    const out = await call('canvas_open', { id, version: 1 })
    expect(opener).toHaveBeenCalledWith(`vide-canvas://${id}/v1/`)
    expect(out).toContain('version 1')
    await call('canvas_open', { id })
    expect(opener).toHaveBeenLastCalledWith(`vide-canvas://${id}/`)
    await expect(call('canvas_open', { id, version: 0 })).rejects.toThrow(/positive/)
    await expect(call('canvas_open', { id: 'abcdefghij12' })).rejects.toThrow(/No canvas/)
  })
})

describe('boards and edits', () => {
  it('publishes frames as a board and lists them on read', async () => {
    const out = await call('canvas_publish', {
      title: 'Options',
      frames: [{ name: 'Blue', html: '<p>blue</p>' }, { name: 'Red', html: '<p>red</p>', interactive: true, width: 400, height: 300 }],
    })
    const id = idOf(out)
    expect(out).toContain('version 1')
    const listing = await call('canvas_read', { id })
    expect(listing).toContain('"Blue"')
    expect(listing).toContain('"Red" 400x300 (interactive)')
    expect(await call('canvas_read', { id, frame: 'Red' })).toContain('<p>red</p>')
  })

  it('applies edits, to a page and to a board frame', async () => {
    const page = idOf(await call('canvas_publish', { title: 'P', html: '<h1>Old</h1>' }))
    const out = await call('canvas_publish', { id: page, edits: [{ old_str: 'Old', new_str: 'New' }] })
    expect(out).toContain('version 2')
    expect(await call('canvas_read', { id: page })).toContain('<h1>New</h1>')

    const board = idOf(await call('canvas_publish', { title: 'B', frames: [{ name: 'A', html: 'aa' }, { name: 'B', html: 'bb' }] }))
    await call('canvas_publish', { id: board, frame: 'B', edits: [{ old_str: 'bb', new_str: 'cc' }] })
    expect(await call('canvas_read', { id: board, frame: 'B' })).toContain('cc')
    expect(await call('canvas_read', { id: board, frame: 'A' })).toContain('aa')
  })

  it('needs exactly one source, and an id for edits', async () => {
    await expect(call('canvas_publish', { title: 'x' })).rejects.toThrow(/exactly one/)
    await expect(call('canvas_publish', { title: 'x', html: 'a', frames: [{ name: 'a', html: 'b' }] })).rejects.toThrow(/exactly one/)
    await expect(call('canvas_publish', { edits: [{ old_str: 'a', new_str: 'b' }] })).rejects.toThrow(/id/)
  })

  it('tells the model about boards', () => {
    expect(CANVAS_INSTRUCTIONS).toMatch(/BOARD/)
  })
})

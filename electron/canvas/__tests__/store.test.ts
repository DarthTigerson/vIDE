import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync, symlinkSync, mkdirSync, readdirSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  publishCanvas, listCanvases, readCanvasHtml, writeAsset, readMeta, canvasDir, isValidCanvasId,
  deleteCanvas, validateRelativePath, MAX_VERSIONS, MAX_HTML_BYTES, MAX_ASSET_BYTES,
} from '../store'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'canvas-store-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const b64 = (s: string | Buffer) => Buffer.from(s).toString('base64')

describe('ids and paths', () => {
  it('accepts only 12 lowercase alphanumerics', () => {
    expect(isValidCanvasId('abcdefghij12')).toBe(true)
    for (const bad of ['', 'ABCDEFGHIJ12', 'abcdefghij1', '../abcdefghi', 'abcdefghij12/', 'abc defghij1', 12, null]) {
      expect(isValidCanvasId(bad)).toBe(false)
    }
    expect(() => canvasDir(dir, '../x')).toThrow(/Invalid canvas id/)
  })

  it('rejects absolute, traversing and odd relative paths', () => {
    expect(validateRelativePath('img/logo.png')).toBe('img/logo.png')
    for (const bad of ['', '/etc/passwd', '../x', 'a/../b', 'a//b', './a', 'a\\b', 'a/', 'a\0b']) {
      expect(() => validateRelativePath(bad)).toThrow()
    }
  })
})

describe('publishCanvas', () => {
  it('creates a canvas with a random id and version 1', () => {
    const { id, version, created } = publishCanvas(dir, { title: 'Hello', html: '<h1>hi</h1>', projectRoot: '/p' })
    expect(id).toMatch(/^[a-z0-9]{12}$/)
    expect(version).toBe(1)
    expect(created).toBe(true)
    expect(readFileSync(join(dir, 'canvas', id, 'v1', 'index.html'), 'utf-8')).toBe('<h1>hi</h1>')
    expect(readMeta(dir, id)).toMatchObject({ title: 'Hello', projectRoot: '/p', versions: [{ n: 1 }] })
  })

  it('adds a version when given an existing id, and updates the title', () => {
    const { id } = publishCanvas(dir, { title: 'A', html: 'one' })
    const second = publishCanvas(dir, { title: 'B', html: 'two', id })
    expect(second).toMatchObject({ id, version: 2, created: false })
    expect(readCanvasHtml(dir, id).html).toBe('two')
    expect(readCanvasHtml(dir, id, 1).html).toBe('one')
    expect(readMeta(dir, id)!.title).toBe('B')
  })

  it('refuses an unknown id, bad id, empty title and oversize html', () => {
    expect(() => publishCanvas(dir, { title: 'A', html: 'x', id: 'abcdefghij12' })).toThrow(/No canvas with id/)
    expect(() => publishCanvas(dir, { title: 'A', html: 'x', id: '../..' })).toThrow(/Invalid canvas id/)
    expect(() => publishCanvas(dir, { title: '  ', html: 'x' })).toThrow(/title/)
    expect(() => publishCanvas(dir, { title: 'A', html: 'x'.repeat(MAX_HTML_BYTES + 1) })).toThrow(/limit/)
    expect(existsSync(join(dir, 'canvas'))).toBe(false)
  })

  it('keeps only the newest versions and numbers keep increasing', () => {
    const { id } = publishCanvas(dir, { title: 'A', html: 'v1' })
    for (let i = 2; i <= MAX_VERSIONS + 3; i++) publishCanvas(dir, { title: 'A', html: `v${i}`, id })
    const meta = readMeta(dir, id)!
    expect(meta.versions).toHaveLength(MAX_VERSIONS)
    expect(meta.versions[0].n).toBe(4)
    expect(readdirSync(join(dir, 'canvas', id)).filter((f) => f.startsWith('v'))).toHaveLength(MAX_VERSIONS)
    expect(() => readCanvasHtml(dir, id, 1)).toThrow(/no version 1/)
    expect(readCanvasHtml(dir, id).version).toBe(MAX_VERSIONS + 3)
  })

  it('refuses a new canvas past the canvas cap but still allows new versions', () => {
    mkdirSync(join(dir, 'canvas'), { recursive: true })
    const first = publishCanvas(dir, { title: 'first', html: 'x' })
    for (let i = 1; i < 500; i++) mkdirSync(join(dir, 'canvas', `fill${String(i).padStart(8, '0')}`))
    expect(() => publishCanvas(dir, { title: 'one more', html: 'x' })).toThrow(/500 canvases/)
    expect(publishCanvas(dir, { title: 'first', html: 'y', id: first.id }).version).toBe(2)
  })
})

describe('listCanvases', () => {
  it('lists newest first and filters by title or id', async () => {
    const a = publishCanvas(dir, { title: 'Sales report', html: 'a' })
    await new Promise((r) => setTimeout(r, 5))
    const b = publishCanvas(dir, { title: 'Snake game', html: 'b' })
    expect(listCanvases(dir).map((m) => m.id)).toEqual([b.id, a.id])
    expect(listCanvases(dir, 'SALES').map((m) => m.id)).toEqual([a.id])
    expect(listCanvases(dir, a.id).map((m) => m.id)).toEqual([a.id])
    expect(listCanvases(dir, 'nothing')).toEqual([])
  })

  it('is empty when nothing was ever published', () => {
    expect(listCanvases(dir)).toEqual([])
  })
})

describe('writeAsset', () => {
  it('writes nested assets and appends chunks', () => {
    const { id } = publishCanvas(dir, { title: 'A', html: 'x' })
    expect(writeAsset(dir, id, 'img/logo.png', b64('abc'), false)).toEqual({ path: 'img/logo.png', bytes: 3 })
    expect(writeAsset(dir, id, 'img/logo.png', b64('def'), true).bytes).toBe(6)
    expect(readFileSync(join(dir, 'canvas', id, 'assets', 'img', 'logo.png'), 'utf-8')).toBe('abcdef')
    // Without append it replaces.
    writeAsset(dir, id, 'img/logo.png', b64('z'), false)
    expect(readFileSync(join(dir, 'canvas', id, 'assets', 'img', 'logo.png'), 'utf-8')).toBe('z')
  })

  it('refuses bad ids, escaping paths, bad base64 and unknown canvases', () => {
    const { id } = publishCanvas(dir, { title: 'A', html: 'x' })
    expect(() => writeAsset(dir, '../x', 'a.png', b64('a'), false)).toThrow(/Invalid canvas id/)
    expect(() => writeAsset(dir, 'abcdefghij12', 'a.png', b64('a'), false)).toThrow(/No canvas/)
    expect(() => writeAsset(dir, id, '../meta.json', b64('a'), false)).toThrow(/\.\./)
    expect(() => writeAsset(dir, id, '/abs.png', b64('a'), false)).toThrow(/relative/)
    expect(() => writeAsset(dir, id, 'a.png', 'not base64!', false)).toThrow(/base64/)
    expect(() => writeAsset(dir, id, 'a.png', 'abc', false)).toThrow(/base64/)
  })

  it('refuses to write through a symlink that leaves assets/', () => {
    const { id } = publishCanvas(dir, { title: 'A', html: 'x' })
    const outside = mkdtempSync(join(tmpdir(), 'canvas-outside-'))
    try {
      mkdirSync(join(dir, 'canvas', id, 'assets'), { recursive: true })
      symlinkSync(outside, join(dir, 'canvas', id, 'assets', 'link'))
      expect(() => writeAsset(dir, id, 'link/x.txt', b64('a'), false)).toThrow(/escapes/)
      writeFileSync(join(outside, 'target.txt'), 'keep')
      symlinkSync(join(outside, 'target.txt'), join(dir, 'canvas', id, 'assets', 'f.txt'))
      expect(() => writeAsset(dir, id, 'f.txt', b64('a'), false)).toThrow(/plain file/)
      expect(readFileSync(join(outside, 'target.txt'), 'utf-8')).toBe('keep')
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  })

  it('enforces the per-asset limit across appended chunks', () => {
    const { id } = publishCanvas(dir, { title: 'A', html: 'x' })
    const chunk = Buffer.alloc(MAX_ASSET_BYTES / 2)
    writeAsset(dir, id, 'big.bin', b64(chunk), false)
    writeAsset(dir, id, 'big.bin', b64(chunk), true)
    expect(() => writeAsset(dir, id, 'big.bin', b64('abcd'), true)).toThrow(/limit per asset/)
  })

  it('enforces the per-canvas limit', () => {
    const { id } = publishCanvas(dir, { title: 'A', html: 'x' })
    const chunk = b64(Buffer.alloc(MAX_ASSET_BYTES))
    for (let i = 0; i < 4; i++) writeAsset(dir, id, `f${i}.bin`, chunk, false)
    expect(() => writeAsset(dir, id, 'f4.bin', chunk, false)).toThrow(/50 MB in total/)
  })
})

describe('deleteCanvas', () => {
  it('removes the whole canvas folder and leaves the others', () => {
    const a = publishCanvas(dir, { title: 'A', html: 'x' })
    const b = publishCanvas(dir, { title: 'B', html: 'y' })
    writeAsset(dir, a.id, 'img/a.png', b64('abcd'), false)
    deleteCanvas(dir, a.id)
    expect(existsSync(canvasDir(dir, a.id))).toBe(false)
    expect(listCanvases(dir).map((m) => m.id)).toEqual([b.id])
  })

  it('refuses an id that is not a canvas id, without touching the disk', () => {
    const a = publishCanvas(dir, { title: 'A', html: 'x' })
    expect(() => deleteCanvas(dir, '..')).toThrow(/Invalid canvas id/)
    expect(() => deleteCanvas(dir, '../canvas')).toThrow(/Invalid canvas id/)
    expect(readMeta(dir, a.id)).not.toBeNull()
  })
})

describe('restoreVersion', () => {
  it('publishes a copy of an old page as the new latest', async () => {
    const { mkdtempSync, rmSync } = await import('fs')
    const { tmpdir } = await import('os')
    const { join } = await import('path')
    const { publishCanvas, restoreVersion, readCanvasHtml } = await import('../store')
    const d = mkdtempSync(join(tmpdir(), 'canvas-restore-'))
    try {
      const a = publishCanvas(d, { title: 'A', html: 'one' })
      publishCanvas(d, { title: 'A', html: 'two', id: a.id })
      expect(restoreVersion(d, a.id, 1)).toBe(3)
      expect(readCanvasHtml(d, a.id).html).toBe('one')
      expect(() => restoreVersion(d, a.id, 9)).toThrow(/no version 9/)
    } finally { rmSync(d, { recursive: true, force: true }) }
  })

  it('keeps a board\'s frames and sizes', async () => {
    const { mkdtempSync, rmSync } = await import('fs')
    const { tmpdir } = await import('os')
    const { join } = await import('path')
    const { publishCanvas, restoreVersion, readMeta, readCanvasHtml } = await import('../store')
    const d = mkdtempSync(join(tmpdir(), 'canvas-restore-'))
    try {
      const a = publishCanvas(d, { title: 'B', frames: [{ name: 'One', html: '<p>1</p>', width: 500, height: 300 }], kind: 'deck' })
      publishCanvas(d, { title: 'B', html: 'page', id: a.id })
      const n = restoreVersion(d, a.id, 1)
      const entry = readMeta(d, a.id)!.versions.find((v) => v.n === n)!
      expect(entry.kind).toBe('deck')
      expect(entry.frames).toMatchObject([{ slug: 'one', width: 500, height: 300 }])
      expect(readCanvasHtml(d, a.id, n, 'one').html).toBe('<p>1</p>')
    } finally { rmSync(d, { recursive: true, force: true }) }
  })
})

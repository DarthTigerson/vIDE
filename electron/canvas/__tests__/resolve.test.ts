import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, symlinkSync, mkdirSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { parseCanvasUrl, resolveCanvasFile, contentTypeFor, canvasUrl } from '../resolve'
import { publishCanvas, writeAsset } from '../store'

const ID = 'abcdefghij12'

describe('parseCanvasUrl', () => {
  it('reads pages, versions and assets', () => {
    expect(parseCanvasUrl(`vide-canvas://${ID}/`)).toEqual({ id: ID, kind: 'page', version: 'latest', rel: 'index.html' })
    expect(parseCanvasUrl(`vide-canvas://${ID}/v3/`)).toEqual({ id: ID, kind: 'page', version: 3, rel: 'index.html' })
    expect(parseCanvasUrl(`vide-canvas://${ID}/v3`)).toEqual({ id: ID, kind: 'page', version: 3, rel: 'index.html' })
    expect(parseCanvasUrl(`vide-canvas://${ID}/v3/style.css`)).toEqual({ id: ID, kind: 'page', version: 3, rel: 'style.css' })
    expect(parseCanvasUrl(`vide-canvas://${ID}/assets/img/a%20b.png`)).toEqual({ id: ID, kind: 'asset', rel: 'img/a b.png' })
    expect(parseCanvasUrl(`vide-canvas://${ID}/v2/assets/a.png`)).toEqual({ id: ID, kind: 'asset', rel: 'a.png' })
  })

  it('rejects traversal, bad ids, other schemes and malformed input', () => {
    for (const bad of [
      `vide-canvas://${ID}/assets/..%2fmeta.json`,
      `vide-canvas://${ID}/assets/a%5cb`,
      `vide-canvas://${ID}//assets/x`,
      `vide-canvas://${ID}/assets/`,
      `vide-canvas://${ID}/assets/%zz`,
      'vide-canvas://short/',
      'vide-canvas://ABCDEFGHIJ12/..',
      `https://${ID}/`,
      'not a url',
    ]) {
      expect(parseCanvasUrl(bad), bad).toBeNull()
    }
  })

  it('builds URLs', () => {
    expect(canvasUrl(ID)).toBe(`vide-canvas://${ID}/`)
    expect(canvasUrl(ID, 2)).toBe(`vide-canvas://${ID}/v2/`)
  })
})

describe('contentTypeFor', () => {
  it('maps common types and falls back to octet-stream', () => {
    expect(contentTypeFor('a/index.html')).toBe('text/html; charset=utf-8')
    expect(contentTypeFor('x.SVG')).toBe('image/svg+xml')
    expect(contentTypeFor('x.woff2')).toBe('font/woff2')
    expect(contentTypeFor('x.unknown')).toBe('application/octet-stream')
  })
})

describe('resolveCanvasFile', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'canvas-resolve-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('serves the latest page, a chosen version and assets', () => {
    const { id } = publishCanvas(dir, { title: 'A', html: 'one' })
    publishCanvas(dir, { title: 'A', html: 'two', id })
    writeAsset(dir, id, 'img/p.png', Buffer.from('png').toString('base64'), false)

    expect(resolveCanvasFile(dir, `vide-canvas://${id}/`)?.file).toMatch(/v2\/index\.html$/)
    expect(resolveCanvasFile(dir, `vide-canvas://${id}/v1/`)?.file).toMatch(/v1\/index\.html$/)
    expect(resolveCanvasFile(dir, `vide-canvas://${id}/`)?.contentType).toBe('text/html; charset=utf-8')
    const asset = resolveCanvasFile(dir, `vide-canvas://${id}/v1/assets/img/p.png`)
    expect(asset?.file).toMatch(/assets\/img\/p\.png$/)
    expect(asset?.contentType).toBe('image/png')
  })

  it('is null for unknown canvases, dropped versions, missing files and meta.json', () => {
    const { id } = publishCanvas(dir, { title: 'A', html: 'one' })
    expect(resolveCanvasFile(dir, `vide-canvas://${ID}/`)).toBeNull()
    expect(resolveCanvasFile(dir, `vide-canvas://${id}/v9/`)).toBeNull()
    expect(resolveCanvasFile(dir, `vide-canvas://${id}/assets/nope.png`)).toBeNull()
    expect(resolveCanvasFile(dir, `vide-canvas://${id}/meta.json`)).toBeNull()
    expect(resolveCanvasFile(dir, `vide-canvas://${id}/assets/../meta.json`)).toBeNull()
  })

  it('does not follow symlinks out of the canvas', () => {
    const { id } = publishCanvas(dir, { title: 'A', html: 'one' })
    const outside = mkdtempSync(join(tmpdir(), 'canvas-secret-'))
    try {
      writeFileSync(join(outside, 'secret.txt'), 'secret')
      mkdirSync(join(dir, 'canvas', id, 'assets'), { recursive: true })
      symlinkSync(join(outside, 'secret.txt'), join(dir, 'canvas', id, 'assets', 'leak.txt'))
      symlinkSync(outside, join(dir, 'canvas', id, 'assets', 'dir'))
      expect(resolveCanvasFile(dir, `vide-canvas://${id}/assets/leak.txt`)).toBeNull()
      expect(resolveCanvasFile(dir, `vide-canvas://${id}/assets/dir/secret.txt`)).toBeNull()
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  })
})

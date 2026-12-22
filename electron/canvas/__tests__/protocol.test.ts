import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { injectRuntime, serveCanvasRequest } from '../protocol'
import { publishCanvas } from '../store'
import { registerCanvasApi, json } from '../api'
import { registerCanvasFeatures } from '../features'

const webDir = join(__dirname, '..', 'web')
let dataDir: string
const ctx = () => ({ dataDir, webDir })
const get = (url: string, init?: RequestInit) => serveCanvasRequest(new Request(url, init), ctx())

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'canvas-protocol-'))
  registerCanvasFeatures(ctx())
})
afterEach(() => rmSync(dataDir, { recursive: true, force: true }))

describe('injectRuntime', () => {
  it('puts the runtime first in <head>, or first in the document without one', () => {
    expect(injectRuntime('<html><head><title>x</title></head></html>', { id: 'a', version: 2 })).toBe(
      '<html><head><script src="/_vide/runtime.js?v=2"></script><title>x</title></head></html>'
    )
    expect(injectRuntime('<!doctype html><p>hi', { id: 'a', version: 1, frame: 'b' })).toBe(
      '<!doctype html><script src="/_vide/runtime.js?v=1&frame=b"></script><p>hi'
    )
  })
})

describe('serveCanvasRequest', () => {
  it('serves pages with the runtime, and the runtime with its context', async () => {
    const { id } = publishCanvas(dataDir, { title: 'A', html: '<head></head><p>one</p>' })
    expect(await (await get(`vide-canvas://${id}/`)).text()).toContain('/_vide/runtime.js?v=1')
    const runtime = await (await get(`vide-canvas://${id}/_vide/runtime.js?v=1`)).text()
    expect(runtime).toContain(`window.__videCanvas = {"id":"${id}","version":1,"frame":null}`)
    expect(runtime).toContain('vide.api = function')
  })

  it("stands the board viewer in for a board's index, and serves its frames", async () => {
    const { id } = publishCanvas(dataDir, { title: 'B', frames: [{ name: 'Option A', html: '<p>a</p>' }, { name: 'Option B', html: '<p>b</p>' }] })
    expect((await get(`vide-canvas://${id}/`)).status).toBe(200)
    expect(await (await get(`vide-canvas://${id}/frames/option-b.html`)).text()).toContain('frame=option-b')
  })

  it('answers /_api routes only to the canvas own origin unless the route is public', async () => {
    const { id } = publishCanvas(dataDir, { title: 'A', html: 'x' })
    registerCanvasApi('echo-test', (request) => json({ path: request.path }))
    registerCanvasApi('public-test', () => json({ ok: true }), { public: true })
    // A same-origin GET carries no Origin; a write without one never comes from a page.
    expect((await get(`vide-canvas://${id}/_api/echo-test/a`)).status).toBe(200)
    expect((await get(`vide-canvas://${id}/_api/echo-test/a`, { method: 'POST', body: '{}' })).status).toBe(403)
    expect((await get(`vide-canvas://${id}/_api/echo-test/a`, { method: 'POST', body: '{}', headers: { Origin: 'null' } })).status).toBe(403)
    expect((await get(`vide-canvas://${id}/_api/echo-test/a`, { headers: { Origin: 'vide-canvas://zzzzzzzzzzzz' } })).status).toBe(403)
    const own = await get(`vide-canvas://${id}/_api/echo-test/a`, { headers: { Origin: `vide-canvas://${id}` } })
    expect(await own.json()).toEqual({ path: ['a'] })
    expect((await get(`vide-canvas://${id}/_api/public-test`)).status).toBe(200)
  })

  it('gives the manifest of a version', async () => {
    const { id } = publishCanvas(dataDir, { title: 'Deck', kind: 'deck', frames: [{ name: 'Intro', html: 'i' }] })
    const manifest = await (await get(`vide-canvas://${id}/_api/manifest`, { headers: { Origin: `vide-canvas://${id}` } })).json()
    expect(manifest).toMatchObject({ id, title: 'Deck', version: 1, kind: 'deck', frames: [{ slug: 'intro', name: 'Intro', width: 1280, height: 720 }] })
  })

  it('does not serve the runtime folder directly or files outside the web folder', async () => {
    const { id } = publishCanvas(dataDir, { title: 'A', html: 'x' })
    expect((await get(`vide-canvas://${id}/_vide/runtime/00-core.js`)).status).toBe(404)
    expect((await get(`vide-canvas://${id}/_vide/..%2F..%2Fstore.ts`)).status).toBe(404)
  })
})

describe('canvas theme', () => {
  it("hands vIDE's colours to the runtime, dropping anything that is not a plain colour", async () => {
    const { setCanvasTheme } = await import('../theme')
    setCanvasTheme({ dark: true, bg: '#111111', accent: 'rgb(219,125,94)', fg: 'red;}</script>', popover: 'url(x)' })
    const { id } = publishCanvas(dataDir, { title: 'A', html: 'x' })
    const runtime = await (await get(`vide-canvas://${id}/_vide/runtime.js?v=1`)).text()
    expect(runtime).toContain('window.__videTheme = {"dark":true,"bg":"#111111","accent":"rgb(219,125,94)"};')
    setCanvasTheme({})
  })
})

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { request } from 'http'
import { tmpdir } from 'os'
import { join } from 'path'
import { publishCanvas } from '../store'
import { registerCanvasFeatures } from '../features'
import { registerCanvasApi, json } from '../api'
import { listShares, startShare, stopAllShares, stopShare } from '../share'

const webDir = join(__dirname, '..', 'web')
let dataDir: string
const ctx = () => ({ dataDir, webDir })

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'canvas-share-'))
  registerCanvasFeatures(ctx())
  registerCanvasApi('secret-test', () => json({ leaked: true }))
})
afterEach(() => {
  stopAllShares()
  rmSync(dataDir, { recursive: true, force: true })
})

// node:http so the Host and Cookie headers can be set freely.
function get(url: string, headers: Record<string, string> = {}, method = 'GET'): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request(url, { method, headers }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf-8') }))
    })
    req.on('error', reject)
    req.end()
  })
}

async function open(id: string) {
  const share = await startShare(ctx(), id, { address: '127.0.0.1' })
  const base = new URL(share.url)
  const origin = base.origin
  const link = await get(share.url)
  const cookie = String(link.headers['set-cookie']?.[0]).split(';')[0]
  return { share, origin, cookie, link, token: base.pathname.split('/')[2] }
}

describe('share server', () => {
  it('starts per canvas on its own port with a 128-bit token, and lists the share', async () => {
    const a = publishCanvas(dataDir, { title: 'A', html: '<p>a</p>' }).id
    const b = publishCanvas(dataDir, { title: 'B', html: '<p>b</p>' }).id
    const one = await startShare(ctx(), a, { address: '127.0.0.1' })
    const two = await startShare(ctx(), b, { address: '127.0.0.1' })
    expect(one.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/c\/[0-9a-f]{32}\/$/)
    expect(new URL(one.url).port).not.toBe(new URL(two.url).port)
    expect(one.qrDataUrl).toMatch(/^data:image\/png;base64,/)
    expect((await startShare(ctx(), a)).url).toBe(one.url)
    expect(listShares().map((s) => s.id).sort()).toEqual([a, b].sort())
  })

  it('serves the canvas read-only after the link sets the cookie', async () => {
    const id = publishCanvas(dataDir, { title: 'A', html: '<head></head><p>hello</p>' }).id
    const { origin, cookie, link } = await open(id)
    expect(link.status).toBe(302)
    expect(link.headers.location).toBe('/')
    const page = await get(`${origin}/`, { Cookie: cookie })
    expect(page.status).toBe(200)
    expect(page.body).toContain('hello')
    expect(page.body).toContain('/_vide/runtime.js')
    expect(page.headers['cache-control']).toBe('no-store')
    expect(page.headers['x-content-type-options']).toBe('nosniff')
    expect(page.headers['content-security-policy']).toBe("frame-ancestors 'self'")
    expect((await get(`${origin}/_vide/runtime.js?v=1`, { Cookie: cookie })).status).toBe(200)
    expect(JSON.parse((await get(`${origin}/_api/manifest`, { Cookie: cookie })).body).id).toBe(id)
  })

  it('serves board frames under absolute paths', async () => {
    const id = publishCanvas(dataDir, { title: 'B', frames: [{ name: 'Option A', html: '<p>fa</p>' }] }).id
    const { origin, cookie } = await open(id)
    expect((await get(`${origin}/v1/frames/option-a.html`, { Cookie: cookie })).body).toContain('fa')
    expect((await get(`${origin}/`, { Cookie: cookie })).status).toBe(200)
  })

  it('refuses anything without the token or cookie', async () => {
    const id = publishCanvas(dataDir, { title: 'A', html: 'a' }).id
    const { origin, cookie, token } = await open(id)
    expect((await get(`${origin}/`)).status).toBe(403)
    expect((await get(`${origin}/`, { Cookie: 'vide_share=nope' })).status).toBe(403)
    expect((await get(`${origin}/c/${'0'.repeat(32)}/`)).status).toBe(403)
    expect(token).toHaveLength(32)
    expect((await get(`${origin}/`, { Cookie: cookie })).status).toBe(200)
  })

  it('answers only manifest and snapshot under /_api, and only GET', async () => {
    const id = publishCanvas(dataDir, { title: 'A', html: 'a' }).id
    const { origin, cookie } = await open(id)
    for (const route of ['db/todos', 'files', 'ask', 'comments', 'secret-test', 'op']) {
      expect((await get(`${origin}/_api/${route}`, { Cookie: cookie })).status).toBe(403)
    }
    expect((await get(`${origin}/_api/snapshot/1/missing.png`, { Cookie: cookie })).status).toBe(404)
    const write = await get(`${origin}/_api/db/todos`, { Cookie: cookie }, 'POST')
    expect(write.status).toBe(405)
  })

  it('rejects a Host that is not this machine', async () => {
    const id = publishCanvas(dataDir, { title: 'A', html: 'a' }).id
    const { origin, cookie } = await open(id)
    expect((await get(`${origin}/`, { Cookie: cookie, Host: 'evil.example.com' })).status).toBe(403)
    expect((await get(`${origin}/`, { Cookie: cookie, Host: `localhost:${new URL(origin).port}` })).status).toBe(200)
  })

  it('stops listening when unshared', async () => {
    const id = publishCanvas(dataDir, { title: 'A', html: 'a' }).id
    const { origin, cookie } = await open(id)
    stopShare(id)
    expect(listShares()).toEqual([])
    await expect(get(`${origin}/`, { Cookie: cookie })).rejects.toThrow()
  })

  it('refuses to share a canvas that does not exist', async () => {
    await expect(startShare(ctx(), 'aaaaaaaaaaaa')).rejects.toThrow(/No such canvas/)
    expect(listShares()).toEqual([])
  })
})

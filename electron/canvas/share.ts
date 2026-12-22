import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'http'
import { randomBytes, timingSafeEqual } from 'crypto'
import { networkInterfaces } from 'os'
import QRCode from 'qrcode'
import type { CanvasApiContext } from './api'
import { serveCanvasRequest } from './protocol'
import { CANVAS_SCHEME, parseCanvasUrl } from './resolve'
import { readMeta } from './store'

// Share a canvas read-only on the local network. Each shared canvas gets its
// own HTTP server on its own random port, so the page's absolute paths
// (/v3/frames/x.html, /_api/...) work unchanged: the server IS that canvas.
// The link is http://<lan-ip>:<port>/c/<token>/ with a random 128-bit token;
// opening it sets a cookie holding the token and every other request must carry
// that cookie. Only GETs for pages, assets, frames, /_vide/ and the manifest
// and snapshot routes are answered; db, files, ask and comments are not there
// for a viewer. Servers exist only while shared and die with the app.

export interface CanvasShare {
  id: string
  url: string
  qrDataUrl: string
}

interface Running extends CanvasShare {
  server: Server
  token: string
  port: number
}

const shares = new Map<string, Running>()

// /_api routes a viewer may call.
const VIEWER_API_ROUTES = new Set(['manifest', 'snapshot'])
const COOKIE = 'vide_share'

export function lanAddresses(): string[] {
  const found: string[] = []
  for (const ifaces of Object.values(networkInterfaces())) {
    for (const iface of ifaces ?? []) {
      if (iface.family !== 'IPv4' || iface.internal || iface.address.startsWith('169.254.')) continue
      found.push(iface.address)
    }
  }
  return found
}

function preferredAddress(): string {
  const all = lanAddresses()
  return (
    all.find((a) => a.startsWith('192.168.')) ??
    all.find((a) => a.startsWith('10.')) ??
    all.find((a) => a.startsWith('172.')) ??
    all[0] ??
    '127.0.0.1'
  )
}

function sameToken(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

function cookieOf(request: IncomingMessage): string {
  for (const part of (request.headers.cookie ?? '').split(';')) {
    const [name, ...rest] = part.trim().split('=')
    if (name === COOKIE) return rest.join('=')
  }
  return ''
}

// The Host header must name this machine: a DNS-rebinding page on another name
// could otherwise reach the server through the browser.
function hostAllowed(host: string | undefined, port: number): boolean {
  if (!host) return false
  const allowed = new Set([`localhost:${port}`, `127.0.0.1:${port}`, ...lanAddresses().map((a) => `${a}:${port}`)])
  return allowed.has(host.toLowerCase())
}

function send(res: ServerResponse, status: number, body: string | Buffer, headers: Record<string, string> = {}): void {
  res.writeHead(status, {
    // Lower case, like the forwarded Response headers, so those replace these.
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "frame-ancestors 'self'",
    'content-type': 'text/plain; charset=utf-8',
    ...headers,
  })
  res.end(body)
}

async function handle(ctx: CanvasApiContext, share: Running, req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!hostAllowed(req.headers.host, share.port)) return send(res, 403, 'Forbidden')
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Read only', { allow: 'GET, HEAD' })

  let parsed: URL
  try {
    parsed = new URL(req.url ?? '/', 'http://share.invalid')
  } catch {
    return send(res, 400, 'Bad request')
  }

  // The link: set the cookie, then continue at the canvas's own root.
  const link = /^\/c\/([^/]+)(\/.*)?$/.exec(parsed.pathname)
  if (link) {
    if (!sameToken(link[1], share.token)) return send(res, 403, 'Forbidden')
    return send(res, 302, '', {
      location: `${link[2] ?? '/'}${parsed.search}`,
      'set-cookie': `${COOKIE}=${share.token}; Path=/; HttpOnly; SameSite=Lax`,
    })
  }
  if (!sameToken(cookieOf(req), share.token)) return send(res, 403, 'Forbidden')

  const target = `${CANVAS_SCHEME}://${share.id}${parsed.pathname}${parsed.search}`
  const parsedTarget = parseCanvasUrl(target)
  if (!parsedTarget) return send(res, 404, 'Not found')
  if (parsedTarget.kind === 'api' && !VIEWER_API_ROUTES.has(parsedTarget.path[0])) return send(res, 403, 'Forbidden')
  if (!readMeta(ctx.dataDir, share.id)) return send(res, 404, 'Not found')

  try {
    // The canvas's own origin, which the non-public manifest route requires.
    const response = await serveCanvasRequest(
      new Request(target, { method: req.method, headers: { Origin: `${CANVAS_SCHEME}://${share.id}` } }),
      ctx
    )
    const headers: Record<string, string> = {}
    response.headers.forEach((value, name) => { headers[name] = value })
    send(res, response.status, Buffer.from(await response.arrayBuffer()), headers)
  } catch {
    send(res, 500, 'Could not serve this canvas')
  }
}

function toShare(running: Running): CanvasShare {
  return { id: running.id, url: running.url, qrDataUrl: running.qrDataUrl }
}

// Starts sharing (or returns the share already running for this canvas).
export async function startShare(ctx: CanvasApiContext, id: string, options: { address?: string } = {}): Promise<CanvasShare> {
  const existing = shares.get(id)
  if (existing) return toShare(existing)
  if (!readMeta(ctx.dataDir, id)) throw new Error('No such canvas')

  const token = randomBytes(16).toString('hex')
  const running = { id, token, port: 0, url: '', qrDataUrl: '' } as Running
  const server = createServer((req, res) => { void handle(ctx, running, req, res) })
  running.server = server
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '0.0.0.0', () => resolve())
  })
  try {
    running.port = (server.address() as { port: number }).port
    running.url = `http://${options.address ?? preferredAddress()}:${running.port}/c/${token}/`
    running.qrDataUrl = await QRCode.toDataURL(running.url, { margin: 1, width: 240 })
  } catch (err) {
    server.close()
    throw err
  }
  // A concurrent startShare for the same canvas may have won while we awaited.
  const raced = shares.get(id)
  if (raced) {
    server.close()
    return toShare(raced)
  }
  shares.set(id, running)
  return toShare(running)
}

export function stopShare(id: string): void {
  const running = shares.get(id)
  if (!running) return
  shares.delete(id)
  running.server.closeAllConnections?.()
  running.server.close()
}

export function listShares(): CanvasShare[] {
  return [...shares.values()].map(toShare)
}

export function stopAllShares(): void {
  for (const id of [...shares.keys()]) stopShare(id)
}

// The context the IPC handlers share with (set once by registerCanvasFeatures).
let shareContext: CanvasApiContext | null = null
export function configureShare(ctx: CanvasApiContext): void {
  shareContext = ctx
}
export function shareCanvas(id: string): Promise<CanvasShare> {
  if (!shareContext) throw new Error('Sharing is not set up')
  return startShare(shareContext, id)
}

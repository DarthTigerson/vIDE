import type { CustomScheme, Session } from 'electron'
import { readFile, readdir } from 'fs/promises'
import { join } from 'path'
import { CANVAS_SCHEME, contentTypeFor, parseCanvasUrl, resolveCanvasFile } from './resolve'
import { findVersion, readMeta, realFileInside, versionKind } from './store'
import { apiError, canvasApiRoute, canvasHost, type CanvasApiContext } from './api'
import { canvasTheme } from './theme'

// vIDE Canvas pages are served as vide-canvas://<id>/ from userData/canvas.
//
// Isolation: the scheme is standard, so every canvas id is its own origin and
// one canvas cannot read another's storage or fetch it with credentials. The
// pages open in the Browser panel's views, which are created without a vIDE
// preload (browserViews.ts: contextIsolation, sandbox, no `preload`), so a
// page has no window.api; what it may ask of vIDE goes through /_api/ routes
// (api.ts), checked per origin below. No socket listens, so nothing is
// reachable from the LAN. File lookup is confined to the canvas folder in
// resolve.ts.

// Electron takes one registerSchemesAsPrivileged call, before app ready, so
// main passes this to registerAppScheme (apps/appProtocol.ts) with vide-app.
export function canvasSchemeRegistration(): CustomScheme {
  return { scheme: CANVAS_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }
}

const NO_STORE = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }

function notFound(): Response {
  return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain' } })
}

// Every HTML page gets the runtime (web/runtime/*.js) first thing, told which
// canvas, version and frame it is.
export function injectRuntime(html: string, context: { id: string; version: number; frame?: string }): string {
  const query = new URLSearchParams({ v: String(context.version), ...(context.frame ? { frame: context.frame } : {}) })
  const tag = `<script src="/_vide/runtime.js?${query.toString()}"></script>`
  const head = /<head[^>]*>/i.exec(html)
  if (head) return html.slice(0, head.index + head[0].length) + tag + html.slice(head.index + head[0].length)
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html)
  return doctype ? doctype[0] + tag + html.slice(doctype[0].length) : tag + html
}

// The runtime is every file in web/runtime, in name order, each in its own
// scope, after the context the page was served with.
async function runtimeScript(webDir: string, id: string, query: URLSearchParams): Promise<string> {
  const dir = join(webDir, 'runtime')
  const names = (await readdir(dir)).filter((n) => n.endsWith('.js')).sort()
  const context = { id, version: Number(query.get('v')) || null, frame: query.get('frame') || null }
  const parts = await Promise.all(names.map(async (n) => `;(function(){\n${await readFile(join(dir, n), 'utf-8')}\n})();`))
  return `window.__videCanvas = ${JSON.stringify(context)};\nwindow.__videTheme = ${JSON.stringify(canvasTheme())};\n${parts.join('\n')}`
}

async function serveVideFile(webDir: string, id: string, rel: string, query: URLSearchParams): Promise<Response> {
  if (rel === 'runtime.js') {
    return new Response(await runtimeScript(webDir, id, query), { headers: { 'Content-Type': 'text/javascript; charset=utf-8', ...NO_STORE } })
  }
  const file = realFileInside(webDir, join(webDir, ...rel.split('/')))
  if (!file || file.startsWith(join(webDir, 'runtime'))) return notFound()
  return new Response(new Uint8Array(await readFile(file)), { headers: { 'Content-Type': contentTypeFor(file), ...NO_STORE } })
}

// Chromium sends Origin on every cross-origin request and on same-origin
// writes, but not on same-origin GETs. So: a present Origin must be the
// canvas's own; without one only GET/HEAD pass, which another origin can
// trigger (an <img>) but never read.
function fromOwnOrigin(request: Request, id: string): boolean {
  const origin = request.headers.get('Origin')
  if (origin !== null) return origin === `${CANVAS_SCHEME}://${id}`
  return request.method === 'GET' || request.method === 'HEAD'
}

export async function serveCanvasRequest(request: Request, ctx: CanvasApiContext): Promise<Response> {
  const url = new URL(request.url)
  const host = canvasHost(url.hostname)
  if (host) return host(request, ctx)

  const target = parseCanvasUrl(request.url)
  if (!target) return notFound()

  if (target.kind === 'vide') return serveVideFile(ctx.webDir, target.id, target.rel, url.searchParams)

  if (target.kind === 'api') {
    const route = canvasApiRoute(target.path[0])
    if (!route) return apiError('No such route', 404)
    if (!route.public && !fromOwnOrigin(request, target.id)) {
      return apiError('Only the canvas itself may call this', 403)
    }
    if (!readMeta(ctx.dataDir, target.id)) return apiError('No such canvas', 404)
    const hasBody = request.method !== 'GET' && request.method !== 'HEAD'
    try {
      return await route.handler(
        {
          id: target.id,
          version: target.version,
          path: target.path.slice(1),
          method: request.method,
          query: url.searchParams,
          body: hasBody ? Buffer.from(await request.arrayBuffer()) : null,
          headers: request.headers,
        },
        ctx
      )
    } catch (err) {
      return apiError(err instanceof Error ? err.message : String(err))
    }
  }

  const meta = readMeta(ctx.dataDir, target.id)
  if (!meta) return notFound()

  // A board or deck has no index.html: its viewer stands in.
  if (target.kind === 'page' && target.rel === 'index.html') {
    const entry = findVersion(meta, target.version === 'latest' ? undefined : target.version)
    const kind = versionKind(entry)
    if (entry && kind !== 'page') {
      const viewer = await readFile(join(ctx.webDir, `${kind}.html`), 'utf-8')
      return new Response(injectRuntime(viewer, { id: meta.id, version: entry.n }), {
        headers: { 'Content-Type': 'text/html; charset=utf-8', ...NO_STORE },
      })
    }
  }

  const resolved = resolveCanvasFile(ctx.dataDir, request.url)
  if (!resolved) return notFound()
  try {
    const body = await readFile(resolved.file)
    if (target.kind === 'page' && resolved.contentType.startsWith('text/html')) {
      const version = target.version === 'latest' ? findVersion(meta)!.n : target.version
      const frame = /^frames\/([^/]+)\.html$/.exec(target.rel)?.[1]
      return new Response(injectRuntime(body.toString('utf-8'), { id: meta.id, version, frame }), {
        headers: { 'Content-Type': resolved.contentType, ...NO_STORE },
      })
    }
    // A republish must show on reload, so nothing is cached.
    return new Response(new Uint8Array(body), { headers: { 'Content-Type': resolved.contentType, ...NO_STORE } })
  } catch {
    return notFound()
  }
}

// Per session: protocol.handle on one session does not cover another, so call
// this for the browser tabs' partition (browserViews.ts getBrowserSession).
export function handleCanvasProtocol(ses: Session, ctx: CanvasApiContext): void {
  ses.protocol.handle(CANVAS_SCHEME, (request) => serveCanvasRequest(request, ctx))
}

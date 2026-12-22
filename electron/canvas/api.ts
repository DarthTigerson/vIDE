// Calls a canvas page makes back into vIDE, served by the protocol handler as
// vide-canvas://<id>/_api/<route>/... (protocol.ts). Each feature registers
// its own route here from its main-side module (features.ts), so the page
// runtime (web/runtime/*.js) can reach it with a same-origin fetch: no
// preload, no socket, nothing on the network.
//
// Only the canvas's own origin may call a route unless the route says
// `public`: each canvas id is its own origin, so another canvas or a web page
// in a browser tab cannot read or write this canvas's data (protocol.ts checks
// the Origin header).

export interface CanvasApiRequest {
  id: string
  version: number | 'latest'
  // Segments after the route name: /_api/db/todos/a1 -> ['todos', 'a1'].
  path: string[]
  method: string
  query: URLSearchParams
  // Raw body, null on GET/HEAD.
  body: Buffer | null
  headers: Headers
}

export interface CanvasApiContext {
  dataDir: string
  // vIDE's static canvas files (electron/canvas/web).
  webDir: string
}

export type CanvasApiHandler = (request: CanvasApiRequest, ctx: CanvasApiContext) => Promise<Response> | Response

interface Route {
  handler: CanvasApiHandler
  // Reachable from any origin (still read-only by convention): snapshots,
  // which the gallery shows as <img>.
  public: boolean
}

const routes = new Map<string, Route>()

export function registerCanvasApi(name: string, handler: CanvasApiHandler, options: { public?: boolean } = {}): void {
  routes.set(name, { handler, public: options.public === true })
}

export function canvasApiRoute(name: string): Route | undefined {
  return routes.get(name)
}

// Hosts that are not canvas ids: vide-canvas://gallery/. Each is its own
// origin too, and gets the whole request.
export type CanvasHostHandler = (request: Request, ctx: CanvasApiContext) => Promise<Response> | Response

const hosts = new Map<string, CanvasHostHandler>()

export function registerCanvasHost(name: string, handler: CanvasHostHandler): void {
  hosts.set(name, handler)
}

export function canvasHost(name: string): CanvasHostHandler | undefined {
  return hosts.get(name)
}

export function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  })
}

export function apiError(message: string, status = 400): Response {
  return json({ error: message }, status)
}

// The JSON body of a request, or throws a readable error.
export function readJson(request: CanvasApiRequest): unknown {
  if (!request.body || request.body.length === 0) return undefined
  try {
    return JSON.parse(request.body.toString('utf-8'))
  } catch {
    throw new Error('Body is not valid JSON')
  }
}

import type { CustomScheme, Session } from 'electron'
import { readFile } from 'fs/promises'
import { CANVAS_SCHEME, resolveCanvasFile } from './resolve'

// vIDE Canvas pages are served as vide-canvas://<id>/ from userData/canvas.
//
// Isolation: the scheme is standard, so every canvas id is its own origin and
// one canvas cannot read another's storage or fetch it with credentials. The
// pages open in the Browser panel's views, which are created without a vIDE
// preload (browserViews.ts: contextIsolation, sandbox, no `preload`), so a
// page has no window.api. No socket listens, so nothing is reachable from the
// LAN. File lookup is confined to the canvas folder in resolve.ts.

// Electron takes one registerSchemesAsPrivileged call, before app ready, so
// main passes this to registerAppScheme (apps/appProtocol.ts) with vide-app.
export function canvasSchemeRegistration(): CustomScheme {
  return { scheme: CANVAS_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }
}

// Per session: protocol.handle on one session does not cover another, so call
// this for the browser tabs' partition (browserViews.ts getBrowserSession).
export function handleCanvasProtocol(ses: Session, dataDir: string): void {
  ses.protocol.handle(CANVAS_SCHEME, async (request) => {
    const resolved = resolveCanvasFile(dataDir, request.url)
    if (!resolved) return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain' } })
    try {
      const body = await readFile(resolved.file)
      return new Response(new Uint8Array(body), {
        headers: {
          'Content-Type': resolved.contentType,
          // A republish must show on reload, so nothing is cached.
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      })
    } catch {
      return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain' } })
    }
  })
}

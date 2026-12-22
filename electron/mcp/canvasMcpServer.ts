import { request } from 'http'
import { McpStdioServer } from './protocol'
import { buildCanvasTools, CANVAS_INSTRUCTIONS, type CanvasOpener } from './canvasTools'
import type { CanvasMainClient } from '../canvas/ops'

const dataDir = process.env.VIDE_CANVAS_DATA_DIR
if (!dataDir) {
  process.stderr.write('VIDE_CANVAS_DATA_DIR is not set\n')
  process.exit(1)
}

// Like vide-browser, the window id and shim socket come from the claude CLI's
// own environment. A session started outside vIDE has neither: pages are still
// stored, just not shown.
const windowId = process.env.VIDE_WINDOW_ID
const socketPath = process.env.VIDE_BROWSER_SHIM_SOCK

// POSTs to the shim socket's /open, the route behind plain `open <url>`.
function openThroughShim(socket: string, window: string): CanvasOpener {
  return (url) =>
    new Promise((resolve, reject) => {
      const body = new URLSearchParams({ url }).toString()
      const req = request(
        { socketPath: socket, path: '/open', method: 'POST', headers: { 'X-Vide-Window-Id': window, 'Content-Length': Buffer.byteLength(body) } },
        (res) => {
          res.resume()
          res.on('end', () => (res.statusCode && res.statusCode < 400 ? resolve() : reject(new Error(`vIDE answered ${res.statusCode}`))))
        }
      )
      req.on('error', (err) => reject(new Error(`could not reach vIDE (${err.message})`)))
      req.end(body)
    })
}

// POSTs {op, payload} to the shim socket's /canvas-op (canvas/opRoute.ts).
function mainThroughShim(socket: string, window: string): CanvasMainClient {
  return {
    call: (op, payload) =>
      new Promise((resolve, reject) => {
        const body = JSON.stringify({ op, payload })
        const req = request(
          { socketPath: socket, path: '/canvas-op', method: 'POST', headers: { 'X-Vide-Window-Id': window, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } },
          (res) => {
            const chunks: Buffer[] = []
            res.on('data', (c: Buffer) => chunks.push(c))
            res.on('end', () => {
              let parsed: { result?: unknown; error?: string } = {}
              try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf-8') || '{}') } catch { /* not JSON */ }
              if (res.statusCode && res.statusCode < 400) resolve(parsed.result)
              else reject(new Error(parsed.error ?? `vIDE answered ${res.statusCode}`))
            })
          }
        )
        req.on('error', (err) => reject(new Error(`could not reach vIDE (${err.message})`)))
        req.end(body)
      }),
  }
}

const connected = windowId && socketPath
new McpStdioServer({
  name: 'vide-canvas',
  version: '1.0.0',
  instructions: CANVAS_INSTRUCTIONS,
  tools: buildCanvasTools(dataDir, connected ? openThroughShim(socketPath, windowId) : null, {
    main: connected ? mainThroughShim(socketPath, windowId) : null,
    instanceId: process.env.VIDE_INSTANCE_ID || undefined,
  }),
  input: process.stdin,
  output: process.stdout,
}).start()

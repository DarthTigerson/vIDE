import { request } from 'http'
import { McpStdioServer } from './protocol'
import { buildCanvasTools, CANVAS_INSTRUCTIONS, type CanvasOpener } from './canvasTools'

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

new McpStdioServer({
  name: 'vide-canvas',
  version: '1.0.0',
  instructions: CANVAS_INSTRUCTIONS,
  tools: buildCanvasTools(dataDir, windowId && socketPath ? openThroughShim(socketPath, windowId) : null),
  input: process.stdin,
  output: process.stdout,
}).start()

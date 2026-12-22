import type { BrowserBridge } from '../browserBridge'
import { runCanvasOp } from './ops'

// The vide-canvas MCP server's way to main: POST /canvas-op on the shim
// socket with {op, payload}. A thrown error becomes the bridge's 400 JSON.
export function registerCanvasOpRoute(bridge: BrowserBridge): void {
  bridge.registerRoute('/canvas-op', async (windowId, body) => {
    const { op, payload } = JSON.parse(body || '{}') as { op?: unknown; payload?: unknown }
    if (typeof op !== 'string') throw new Error('Missing op')
    const args = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {}
    return { result: (await runCanvasOp(op, args, { windowId })) ?? null }
  })
}

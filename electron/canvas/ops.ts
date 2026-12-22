// Work a canvas tool needs done by vIDE's main process (rendering a
// screenshot, for one): the vide-canvas MCP server is a separate process with
// no Electron, so it asks main through the shim socket's /canvas-op route
// (main.ts registers it), and Bridge/llama call the same op in-process.
// Each feature registers its ops from its main-side module (features.ts).

export interface CanvasOpContext {
  // The window the asking session belongs to, or -1 when there is none.
  windowId: number
}

export type CanvasOp = (payload: Record<string, unknown>, ctx: CanvasOpContext) => Promise<unknown>

const ops = new Map<string, CanvasOp>()

export function registerCanvasOp(name: string, op: CanvasOp): void {
  ops.set(name, op)
}

export async function runCanvasOp(name: string, payload: Record<string, unknown>, ctx: CanvasOpContext): Promise<unknown> {
  const op = ops.get(name)
  if (!op) throw new Error(`vIDE has no canvas op "${name}"`)
  return op(payload, ctx)
}

// What tools hold: how to reach main. Null when there is no vIDE to ask.
export interface CanvasMainClient {
  call(op: string, payload: Record<string, unknown>): Promise<unknown>
}

export function inProcessCanvasClient(windowId: number): CanvasMainClient {
  return { call: (op, payload) => runCanvasOp(op, payload, { windowId }) }
}

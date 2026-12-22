import type { McpToolDef, McpToolImageResult } from './mcp/protocol'
import { buildTodoTools, TODO_WORKFLOW_INSTRUCTIONS } from './mcp/todoTools'
import { buildNotesTools } from './mcp/notesTools'
import { buildScriptsTools, socketRunner, SCRIPTS_INSTRUCTIONS } from './mcp/scriptsTools'
import { buildBrowserTools, BROWSER_INSTRUCTIONS } from './mcp/browserTools'
import { buildDocsTools, DOCS_INSTRUCTIONS } from './mcp/docsTools'
import { buildCanvasTools, CANVAS_INSTRUCTIONS } from './mcp/canvasTools'
import { inProcessCanvasClient } from './canvas/ops'
import { appToolSet, type AppToolSource } from './mcp/appsTools'

// The vIDE tool groups Claude reaches over MCP (electron/mcp/*McpServer.ts).
// Bridge/llama sessions get the exact same McpToolDef objects, called
// in-process, so every agent has the same tools — a new vIDE tool is written
// once in electron/mcp/ and shows up everywhere.
export type VideToolGroup = 'todos' | 'notes' | 'scripts' | 'browser' | 'docs' | 'canvas'

export const ALL_VIDE_TOOL_GROUPS: VideToolGroup[] = ['todos', 'notes', 'scripts', 'browser', 'docs', 'canvas']

// Groups with no per-feature toggle: always on for every agent.
export const ALWAYS_ON_VIDE_TOOL_GROUPS: VideToolGroup[] = ['docs']

export interface VideToolContext {
  dataDir: string
  // The browser shim socket (BrowserBridge.socketPath). Browser and
  // script-running tools need it plus the window id; without it those groups
  // are skipped, like the MCP servers do outside a vIDE-launched session.
  socketPath?: string
  // Env that puts vIDE's own `open` first on PATH (BrowserBridge.getSpawnEnv);
  // undefined for a window with no vIDE browser, such as a phone session.
  shellEnv?: (windowId: number) => Record<string, string> | undefined
  // Shows a URL in a window's Browser panel (openUrlInWindow). Canvas pages
  // open through it; without it, or for a window id below 0 (the phone's
  // virtual window), canvas tools only report the address.
  openUrl?: (windowId: number, url: string) => void
  // Store apps' agent tools, added to every session (no group, no toggle).
  apps?: AppToolSource
}

// Who a Bridge session's todo tickets and comments are attributed to.
export type BridgeAgentKind = 'bridge' | 'llama'

export interface VideToolSet {
  tools: McpToolDef[]
  instructions: string[]
  // For run_command; when set, pages are also kept inside vIDE (browserGuard).
  shellEnv?: Record<string, string>
}

// `cwd` is the session's project folder (what canvas source_path is confined to).
export function buildVideTools(groups: VideToolGroup[], ctx: VideToolContext, windowId: number, agent: BridgeAgentKind = 'bridge', cwd?: string): VideToolSet {
  const tools: McpToolDef[] = []
  const instructions: string[] = []
  const win = String(windowId)
  for (const group of groups) {
    switch (group) {
      case 'todos':
        tools.push(...buildTodoTools(ctx.dataDir, agent))
        instructions.push(TODO_WORKFLOW_INSTRUCTIONS)
        break
      case 'notes':
        tools.push(...buildNotesTools(ctx.dataDir))
        break
      case 'scripts':
        tools.push(...buildScriptsTools(ctx.dataDir, ctx.socketPath ? socketRunner(ctx.socketPath, win) : undefined))
        instructions.push(SCRIPTS_INSTRUCTIONS)
        break
      case 'browser':
        if (!ctx.socketPath) break
        tools.push(...buildBrowserTools(ctx.socketPath, win))
        instructions.push(BROWSER_INSTRUCTIONS)
        break
      case 'canvas': {
        const openUrl = ctx.openUrl
        const opener = openUrl && windowId >= 0 ? async (url: string) => openUrl(windowId, url) : null
        tools.push(...buildCanvasTools(ctx.dataDir, opener, { cwd, main: windowId >= 0 ? inProcessCanvasClient(windowId) : null }))
        instructions.push(CANVAS_INSTRUCTIONS)
        break
      }
      case 'docs':
        tools.push(...buildDocsTools())
        instructions.push(DOCS_INSTRUCTIONS)
        break
    }
  }
  if (ctx.apps) {
    const fromApps = appToolSet(ctx.apps, windowId)
    tools.push(...fromApps.tools)
    instructions.push(...fromApps.instructions)
  }
  return { tools, instructions, shellEnv: ctx.shellEnv?.(windowId) }
}

export function toOpenAiTool(def: McpToolDef) {
  return { type: 'function' as const, function: { name: def.name, description: def.description, parameters: def.inputSchema } }
}

// Chat-completions tool messages are text-only, so an image result (e.g.
// browser_screenshot) keeps its text and says the image was left out.
export function toolResultText(result: string | McpToolImageResult): string {
  if (typeof result === 'string') return result
  const note = `[${result.image.mimeType} image omitted — this model receives tool results as text only]`
  return result.text ? `${result.text}\n${note}` : note
}

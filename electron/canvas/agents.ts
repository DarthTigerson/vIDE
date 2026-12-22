// What the CLI agents vIDE spawns (claude.ts) need to know about vIDE Canvas:
// whether it is on (the Settings › Agent Tooling switch, told to main through
// canvas:mcp:enable/disable), what to tell Claude in the chat view, and the
// per-launch config that gives Codex the vide-canvas MCP server.

let enabled = false
let launch: { dataDir: string; scriptPath: string; execPath: string } | null = null

export function setCanvasEnabled(on: boolean): void {
  enabled = on
}

export function isCanvasEnabled(): boolean {
  return enabled
}

// Set once by main: where the server script and the canvases live.
export function configureCanvasLaunch(config: { dataDir: string; scriptPath: string; execPath: string }): void {
  launch = config
}

// The chat view runs the CLI with -p, which leaves out Claude Code's
// interactive-only tools: Artifact (with ArtifactComments and ArtifactData)
// and MCP sign-in. Without this Claude says they do not exist.
export function chatViewPrompt(): string {
  const signIn =
    'This view also cannot sign in to MCP servers; for that, say the user can switch to the terminal view ' +
    '(right-click the session, Switch to Terminal) or connect it in their claude.ai connector settings.'
  if (!enabled) {
    return (
      "This session runs in vIDE's chat view, which has no Artifact, ArtifactComments or ArtifactData tools. " +
      'When the user asks for an artifact, say it needs the terminal view: right-click the session and choose ' +
      'Switch to Terminal. The conversation carries over. ' + signIn
    )
  }
  return (
    "This session runs in vIDE's chat view, which has no Artifact, ArtifactComments or ArtifactData tools. " +
    'When the user asks for an artifact, make it with vIDE Canvas (canvas_publish) instead, and tell the user ' +
    'in one line that it is a vIDE Canvas page in a vIDE browser tab, not a claude.ai artifact, and that the ' +
    'terminal view has claude.ai artifacts if they need a link to share. ' + signIn
  )
}

// TOML values for Codex's `-c mcp_servers.vide-canvas.<key>=<value>`, or null
// while Canvas is off. JSON strings are valid TOML basic strings. The window
// id and shim socket go in explicitly: Codex does not hand its own
// environment to MCP servers.
export function codexCanvasConfig(windowEnv: Record<string, string> | undefined, instanceId?: string): Record<string, string> | null {
  if (!enabled || !launch) return null
  const env: Record<string, string> = { VIDE_CANVAS_DATA_DIR: launch.dataDir, ELECTRON_RUN_AS_NODE: '1' }
  if (windowEnv?.VIDE_WINDOW_ID && windowEnv.VIDE_BROWSER_SHIM_SOCK) {
    env.VIDE_WINDOW_ID = windowEnv.VIDE_WINDOW_ID
    env.VIDE_BROWSER_SHIM_SOCK = windowEnv.VIDE_BROWSER_SHIM_SOCK
  }
  // Which session published a canvas, so a comment can be sent back to it.
  if (instanceId) env.VIDE_INSTANCE_ID = instanceId
  const table = Object.entries(env).map(([key, value]) => `${key}=${JSON.stringify(value)}`).join(',')
  return {
    VIDE_CODEX_CANVAS_COMMAND: `mcp_servers.vide-canvas.command=${JSON.stringify(launch.execPath)}`,
    VIDE_CODEX_CANVAS_ARGS: `mcp_servers.vide-canvas.args=[${JSON.stringify(launch.scriptPath)}]`,
    VIDE_CODEX_CANVAS_ENV: `mcp_servers.vide-canvas.env={${table}}`,
  }
}

// Appended to the codex command when codexCanvasConfig is not null; the
// values travel in the env above, so nothing in them needs shell quoting.
export const CODEX_CANVAS_FLAGS = '-c "$VIDE_CODEX_CANVAS_COMMAND" -c "$VIDE_CODEX_CANVAS_ARGS" -c "$VIDE_CODEX_CANVAS_ENV"'

// Claude's --mcp-config JSON for vide-canvas, or null while Canvas is off.
// Its window env goes in explicitly too, so the server can open pages.
export function claudeCanvasConfig(windowEnv: Record<string, string> | undefined, instanceId?: string): Record<string, string> | null {
  if (!enabled || !launch) return null
  const env: Record<string, string> = { VIDE_CANVAS_DATA_DIR: launch.dataDir, ELECTRON_RUN_AS_NODE: '1' }
  if (windowEnv?.VIDE_WINDOW_ID && windowEnv.VIDE_BROWSER_SHIM_SOCK) {
    env.VIDE_WINDOW_ID = windowEnv.VIDE_WINDOW_ID
    env.VIDE_BROWSER_SHIM_SOCK = windowEnv.VIDE_BROWSER_SHIM_SOCK
  }
  // Which session published a canvas, so a comment can be sent back to it.
  if (instanceId) env.VIDE_INSTANCE_ID = instanceId
  const server = { type: 'stdio', command: launch.execPath, args: [launch.scriptPath], env }
  return { VIDE_CANVAS_MCP_CONFIG: JSON.stringify({ mcpServers: { 'vide-canvas': server } }) }
}

// --mcp-config takes several values, so it goes right after the command,
// before another flag ends it.
export const CLAUDE_CANVAS_FLAGS = '--mcp-config "$VIDE_CANVAS_MCP_CONFIG"'

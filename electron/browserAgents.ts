// How the CLI agents vIDE spawns (claude.ts) get the vide-browser MCP server:
// per launch, never through Claude's global config, the same way vIDE Canvas
// does (canvas/agents.ts). So a sub-agent gets it too, and so does Codex, and
// an unpackaged run uses its own built server script, not the installed app's.
// On/off is the Settings switch, told to main through browser:mcp:enable/disable.

let enabled = false
let launch: { scriptPath: string; execPath: string } | null = null

export function setBrowserEnabled(on: boolean): void {
  enabled = on
}

export function isBrowserEnabled(): boolean {
  return enabled
}

// Set once by main: where the built server script lives.
export function configureBrowserLaunch(config: { scriptPath: string; execPath: string }): void {
  launch = config
}

// Neither CLI hands its own environment to MCP servers reliably, so the
// window, shim socket and session go in explicitly.
function serverEnv(windowEnv: Record<string, string> | undefined, instanceId?: string): Record<string, string> {
  const env: Record<string, string> = { ELECTRON_RUN_AS_NODE: '1' }
  if (windowEnv?.VIDE_WINDOW_ID && windowEnv.VIDE_BROWSER_SHIM_SOCK) {
    env.VIDE_WINDOW_ID = windowEnv.VIDE_WINDOW_ID
    env.VIDE_BROWSER_SHIM_SOCK = windowEnv.VIDE_BROWSER_SHIM_SOCK
  }
  // Which session's tab the tools drive.
  if (instanceId) env.VIDE_INSTANCE_ID = instanceId
  return env
}

// TOML values for Codex's `-c mcp_servers.vide-browser.<key>=<value>`, or null
// while the switch is off. JSON strings are valid TOML basic strings.
export function codexBrowserConfig(windowEnv: Record<string, string> | undefined, instanceId?: string): Record<string, string> | null {
  if (!enabled || !launch) return null
  const table = Object.entries(serverEnv(windowEnv, instanceId)).map(([key, value]) => `${key}=${JSON.stringify(value)}`).join(',')
  return {
    VIDE_CODEX_BROWSER_COMMAND: `mcp_servers.vide-browser.command=${JSON.stringify(launch.execPath)}`,
    VIDE_CODEX_BROWSER_ARGS: `mcp_servers.vide-browser.args=[${JSON.stringify(launch.scriptPath)}]`,
    VIDE_CODEX_BROWSER_ENV: `mcp_servers.vide-browser.env={${table}}`,
  }
}

// Appended to the codex command when codexBrowserConfig is not null; the
// values travel in the env above, so nothing in them needs shell quoting.
export const CODEX_BROWSER_FLAGS = '-c "$VIDE_CODEX_BROWSER_COMMAND" -c "$VIDE_CODEX_BROWSER_ARGS" -c "$VIDE_CODEX_BROWSER_ENV"'

// Claude's --mcp-config JSON for vide-browser, or null while the switch is off.
export function claudeBrowserConfig(windowEnv: Record<string, string> | undefined, instanceId?: string): Record<string, string> | null {
  if (!enabled || !launch) return null
  const server = { type: 'stdio', command: launch.execPath, args: [launch.scriptPath], env: serverEnv(windowEnv, instanceId) }
  return { VIDE_BROWSER_MCP_CONFIG: JSON.stringify({ mcpServers: { 'vide-browser': server } }) }
}

// --mcp-config takes several values: this follows CLAUDE_CANVAS_FLAGS when
// Canvas is on, and needs the flag itself when it is not.
export const CLAUDE_BROWSER_ARG = '"$VIDE_BROWSER_MCP_CONFIG"'
export const CLAUDE_BROWSER_FLAGS = `--mcp-config ${CLAUDE_BROWSER_ARG}`

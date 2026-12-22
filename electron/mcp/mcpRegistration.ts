import { app, ipcMain } from 'electron'
import { execFile } from 'child_process'
import { join } from 'path'
import { mkdir, writeFile } from 'fs/promises'
import { existsSync } from 'fs'
import { isIsolatedDevProfile } from '../devProfile'
import { configureCanvasLaunch, setCanvasEnabled } from '../canvas/agents'

export const MCP_SERVER_NAME = 'vide-todos'
export const NOTES_MCP_SERVER_NAME = 'vide-notes'
export const CANVAS_MCP_SERVER_NAME = 'vide-canvas'
export const BROWSER_MCP_SERVER_NAME = 'vide-browser'
export const SCRIPTS_MCP_SERVER_NAME = 'vide-scripts'
export const SEARCH_MCP_SERVER_NAME = 'vide-search'
export const DOCS_MCP_SERVER_NAME = 'vide-docs'
export const APPS_MCP_SERVER_NAME = 'vide-apps'

function run(command: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(command, args, (err, stdout, stderr) => {
      if (err) reject(err)
      else resolve({ stdout: String(stdout), stderr: String(stderr) })
    })
  })
}

// Every `claude mcp ...` / `claude plugin ...` call writes the user's global
// Claude Code config, shared with the installed vIDE. An isolated dev build
// (see devProfile.ts) skips them, so testing a branch cannot repoint the real
// app's MCP servers at the dev binary and dev data dir (VIDE-24).
function runClaude(claudeBin: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  if (isIsolatedDevProfile()) {
    console.log(`[dev-profile] Skipped global Claude Code config change: claude ${args.slice(0, 3).join(' ')}`)
    return Promise.resolve({ stdout: '', stderr: '' })
  }
  return run(claudeBin, args)
}

function shQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

// `claude` is typically only resolvable through the user's own login shell
// (nvm, homebrew, etc. modify PATH in shell profiles, not in the environment
// Electron itself inherits) — same reasoning as the interactive spawn in
// electron/claude.ts, but here we only need the resolved absolute path, not
// an interactive session.
async function resolveClaudeBinary(): Promise<string> {
  const shell = process.env.SHELL ?? '/bin/zsh'
  const { stdout } = await run(shell, ['-lic', 'command -v claude'])
  const path = stdout.trim().split('\n').pop()
  if (!path) throw new Error("'claude' was not found in PATH — install the Claude Code CLI first")
  return path
}

export const ENFORCER_PLUGIN_NAME = 'vide-todo-enforcer'
export const ENFORCER_MARKETPLACE_NAME = 'vide-marketplace'

function enforcerMarketplaceDir(): string {
  return join(app.getPath('userData'), 'todo-enforcer-plugin', ENFORCER_MARKETPLACE_NAME)
}

function enforcerPluginDir(): string {
  return join(enforcerMarketplaceDir(), 'plugins', ENFORCER_PLUGIN_NAME)
}

function enforcerHookScriptPath(): string {
  return join(__dirname, 'todoEnforcerHookMain.js')
}

// Generates the marketplace + plugin + hooks.json files vide-todo-enforcer
// needs, entirely under userData. Hook command entries can't declare their
// own env vars, so the ELECTRON_RUN_AS_NODE=1 the hook process needs (same
// requirement as todoMcpServer.js) is baked directly into the generated
// shell command string, along with the resolved data directory — both
// values vIDE already knows at generation time, so there's no need to rely
// on ${CLAUDE_PLUGIN_ROOT}-style placeholder resolution.
async function writeEnforcerPluginFiles(): Promise<void> {
  const description =
    'Blocks Claude from ending a turn until it has logged a progress comment on the vIDE todo ticket it started working on.'

  const marketplaceClaudePluginDir = join(enforcerMarketplaceDir(), '.claude-plugin')
  await mkdir(marketplaceClaudePluginDir, { recursive: true })
  await writeFile(
    join(marketplaceClaudePluginDir, 'marketplace.json'),
    JSON.stringify(
      {
        name: ENFORCER_MARKETPLACE_NAME,
        owner: { name: 'vIDE' },
        plugins: [{ name: ENFORCER_PLUGIN_NAME, source: `./plugins/${ENFORCER_PLUGIN_NAME}`, description }],
      },
      null,
      2
    )
  )

  const pluginClaudePluginDir = join(enforcerPluginDir(), '.claude-plugin')
  await mkdir(pluginClaudePluginDir, { recursive: true })
  await writeFile(
    join(pluginClaudePluginDir, 'plugin.json'),
    JSON.stringify({ name: ENFORCER_PLUGIN_NAME, description, version: '1.0.0' }, null, 2)
  )

  const hooksDir = join(enforcerPluginDir(), 'hooks')
  await mkdir(hooksDir, { recursive: true })
  const execPath = shQuote(process.execPath)
  const command =
    `[ -x ${execPath} ] || exit 0; ` +
    `ELECTRON_RUN_AS_NODE=1 ${execPath} ${shQuote(enforcerHookScriptPath())} ${shQuote(app.getPath('userData'))}`
  await writeFile(
    join(hooksDir, 'hooks.json'),
    JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command }] }] } }, null, 2)
  )
}

export async function enableTodoEnforcerPlugin(): Promise<void> {
  await writeEnforcerPluginFiles()
  const claudeBin = await resolveClaudeBinary()
  try {
    await runClaude(claudeBin, ['plugin', 'marketplace', 'add', enforcerMarketplaceDir()])
  } catch {
    // already added — fine, installing below still picks up any file changes
  }
  await runClaude(claudeBin, [
    'plugin',
    'install',
    `${ENFORCER_PLUGIN_NAME}@${ENFORCER_MARKETPLACE_NAME}`,
    '--scope',
    'user',
  ])
}

// Best-effort, matching disableTodoMcp's style: turning the toggle off
// should always succeed locally even if nothing was actually installed.
export async function disableTodoEnforcerPlugin(): Promise<void> {
  try {
    const claudeBin = await resolveClaudeBinary()
    await runClaude(claudeBin, ['plugin', 'uninstall', `${ENFORCER_PLUGIN_NAME}@${ENFORCER_MARKETPLACE_NAME}`])
  } catch {
    // ignore — nothing to clean up, or claude isn't on PATH anymore
  }
}

function scriptPath(): string {
  return join(__dirname, 'todoMcpServer.js')
}

// Registered at user scope (not project scope) so it's available in every
// vIDE-launched Claude Code session regardless of which repo is open, and so
// it never writes an .mcp.json into the user's project directories. Runs via
// Electron's own bundled binary in ELECTRON_RUN_AS_NODE mode rather than a
// system `node`, so it works for packaged installs where Node isn't
// necessarily installed, and can still read the script out of app.asar.
export async function enableTodoMcp(): Promise<void> {
  const claudeBin = await resolveClaudeBinary()
  // Remove first so re-enabling always works even if already registered
  try { await runClaude(claudeBin, ['mcp', 'remove', MCP_SERVER_NAME, '--scope', 'user']) } catch { /* not registered */ }
  try {
    await runClaude(claudeBin, [
      'mcp',
      'add',
      MCP_SERVER_NAME,
      '--scope',
      'user',
      '-e',
      `VIDE_TODOS_DATA_DIR=${app.getPath('userData')}`,
      '-e',
      'ELECTRON_RUN_AS_NODE=1',
      '--',
      process.execPath,
      scriptPath(),
    ])
  } catch (err) {
    const msg = ((err as { stderr?: string }).stderr ?? '') + ((err as Error).message ?? '')
    if (!msg.includes('already exists')) throw err
  }
}

// Best-effort: turning the toggle off should always succeed locally even if
// the server was never actually registered (e.g. a previous enable failed).
export async function disableTodoMcp(): Promise<void> {
  try {
    const claudeBin = await resolveClaudeBinary()
    await runClaude(claudeBin, ['mcp', 'remove', MCP_SERVER_NAME, '--scope', 'user'])
  } catch {
    // ignore — nothing to clean up, or claude isn't on PATH anymore
  }
}

export function registerTodoMcpHandlers(): void {
  ipcMain.handle('todos:mcp:enable', async () => {
    await enableTodoMcp()
    try {
      await enableTodoEnforcerPlugin()
    } catch (err) {
      console.error(
        'Failed to install the todo-enforcer plugin — Claude can still see and manage todos via MCP, ' +
          'but the progress-comment enforcement hook is not active:',
        err
      )
    }
  })
  ipcMain.handle('todos:mcp:disable', () => Promise.all([disableTodoMcp(), disableTodoEnforcerPlugin()]))
}

function notesMcpScriptPath(): string {
  return join(__dirname, 'notesMcpServer.js')
}

export async function enableNotesMcp(): Promise<void> {
  const claudeBin = await resolveClaudeBinary()
  // Remove first so re-enabling always works even if already registered
  try { await runClaude(claudeBin, ['mcp', 'remove', NOTES_MCP_SERVER_NAME, '--scope', 'user']) } catch { /* not registered */ }
  try {
    await runClaude(claudeBin, [
      'mcp',
      'add',
      NOTES_MCP_SERVER_NAME,
      '--scope',
      'user',
      '-e',
      `VIDE_NOTES_DATA_DIR=${app.getPath('userData')}`,
      '-e',
      'ELECTRON_RUN_AS_NODE=1',
      '--',
      process.execPath,
      notesMcpScriptPath(),
    ])
  } catch (err) {
    const msg = ((err as { stderr?: string }).stderr ?? '') + ((err as Error).message ?? '')
    if (!msg.includes('already exists')) throw err
  }
}

export async function disableNotesMcp(): Promise<void> {
  try {
    const claudeBin = await resolveClaudeBinary()
    await runClaude(claudeBin, ['mcp', 'remove', NOTES_MCP_SERVER_NAME, '--scope', 'user'])
  } catch {
    // ignore
  }
}

export function registerNotesMcpHandlers(): void {
  ipcMain.handle('notes:mcp:enable', () => enableNotesMcp())
  ipcMain.handle('notes:mcp:disable', () => disableNotesMcp())
}

function canvasMcpScriptPath(): string {
  return join(__dirname, 'canvasMcpServer.js')
}

// The window id and shim socket the server needs come from the CLI's
// inherited env (as for vide-browser), so only the data dir is registered.
export async function enableCanvasMcp(): Promise<void> {
  const claudeBin = await resolveClaudeBinary()
  try { await runClaude(claudeBin, ['mcp', 'remove', CANVAS_MCP_SERVER_NAME, '--scope', 'user']) } catch { /* not registered */ }
  try {
    await runClaude(claudeBin, [
      'mcp',
      'add',
      CANVAS_MCP_SERVER_NAME,
      '--scope',
      'user',
      '-e',
      `VIDE_CANVAS_DATA_DIR=${app.getPath('userData')}`,
      '-e',
      'ELECTRON_RUN_AS_NODE=1',
      '--',
      process.execPath,
      canvasMcpScriptPath(),
    ])
  } catch (err) {
    const msg = ((err as { stderr?: string }).stderr ?? '') + ((err as Error).message ?? '')
    if (!msg.includes('already exists')) throw err
  }
}

export async function disableCanvasMcp(): Promise<void> {
  try {
    const claudeBin = await resolveClaudeBinary()
    await runClaude(claudeBin, ['mcp', 'remove', CANVAS_MCP_SERVER_NAME, '--scope', 'user'])
  } catch {
    // ignore
  }
}

export function registerCanvasMcpHandlers(): void {
  configureCanvasLaunch({ dataDir: app.getPath('userData'), scriptPath: canvasMcpScriptPath(), execPath: process.execPath })
  // The switch also decides what Codex and the chat view get at their next start.
  ipcMain.handle('canvas:mcp:enable', () => {
    setCanvasEnabled(true)
    return enableCanvasMcp()
  })
  ipcMain.handle('canvas:mcp:disable', () => {
    setCanvasEnabled(false)
    return disableCanvasMcp()
  })
}

function browserMcpScriptPath(): string {
  return join(__dirname, 'browserMcpServer.js')
}

// No `-e`-registered data dir here, unlike todos/notes — this server's
// per-window state (VIDE_WINDOW_ID / VIDE_BROWSER_SHIM_SOCK) comes from
// inheriting the `claude` CLI process's own environment at spawn time
// (see browserMcpServer.ts), not from anything fixed at registration time.
export async function enableBrowserMcp(): Promise<void> {
  const claudeBin = await resolveClaudeBinary()
  // Remove first so re-enabling always works even if already registered
  try { await runClaude(claudeBin, ['mcp', 'remove', BROWSER_MCP_SERVER_NAME, '--scope', 'user']) } catch { /* not registered */ }
  try {
    await runClaude(claudeBin, [
      'mcp',
      'add',
      BROWSER_MCP_SERVER_NAME,
      '--scope',
      'user',
      '-e',
      'ELECTRON_RUN_AS_NODE=1',
      '--',
      process.execPath,
      browserMcpScriptPath(),
    ])
  } catch (err) {
    // If remove didn't fully clear it, "already exists" means the server is
    // registered — which is the goal, so treat it as success.
    const msg = ((err as { stderr?: string }).stderr ?? '') + ((err as Error).message ?? '')
    if (!msg.includes('already exists')) throw err
  }
}

export async function disableBrowserMcp(): Promise<void> {
  try {
    const claudeBin = await resolveClaudeBinary()
    await runClaude(claudeBin, ['mcp', 'remove', BROWSER_MCP_SERVER_NAME, '--scope', 'user'])
  } catch {
    // ignore
  }
}

export function registerBrowserMcpHandlers(): void {
  ipcMain.handle('browser:mcp:enable', () => enableBrowserMcp())
  ipcMain.handle('browser:mcp:disable', () => disableBrowserMcp())
}

function scriptsMcpScriptPath(): string {
  return join(__dirname, 'scriptsMcpServer.js')
}

// Same shape as vide-notes: the data dir is fixed at registration, so
// list/read/create/update work from any session. run_script additionally
// needs VIDE_WINDOW_ID / VIDE_BROWSER_SHIM_SOCK, inherited (like
// vide-browser) only when spawned by a vIDE Claude panel.
export async function enableScriptsMcp(): Promise<void> {
  const claudeBin = await resolveClaudeBinary()
  try { await runClaude(claudeBin, ['mcp', 'remove', SCRIPTS_MCP_SERVER_NAME, '--scope', 'user']) } catch { /* not registered */ }
  try {
    await runClaude(claudeBin, [
      'mcp',
      'add',
      SCRIPTS_MCP_SERVER_NAME,
      '--scope',
      'user',
      '-e',
      `VIDE_SCRIPTS_DATA_DIR=${app.getPath('userData')}`,
      '-e',
      'ELECTRON_RUN_AS_NODE=1',
      '--',
      process.execPath,
      scriptsMcpScriptPath(),
    ])
  } catch (err) {
    const msg = ((err as { stderr?: string }).stderr ?? '') + ((err as Error).message ?? '')
    if (!msg.includes('already exists')) throw err
  }
}

export async function disableScriptsMcp(): Promise<void> {
  try {
    const claudeBin = await resolveClaudeBinary()
    await runClaude(claudeBin, ['mcp', 'remove', SCRIPTS_MCP_SERVER_NAME, '--scope', 'user'])
  } catch {
    // ignore
  }
}

export function registerScriptsMcpHandlers(): void {
  ipcMain.handle('scripts:mcp:enable', () => enableScriptsMcp())
  ipcMain.handle('scripts:mcp:disable', () => disableScriptsMcp())
}

function docsMcpScriptPath(): string {
  return join(__dirname, 'docsMcpServer.js')
}

// No toggle: doc_outline/read_doc_section are part of every agent's base
// toolset (Bridge/llama get them in-process), so this is registered on every
// launch, which also keeps the script path current across dev/packaged runs.
export async function enableDocsMcp(): Promise<void> {
  const claudeBin = await resolveClaudeBinary()
  try { await runClaude(claudeBin, ['mcp', 'remove', DOCS_MCP_SERVER_NAME, '--scope', 'user']) } catch { /* not registered */ }
  try {
    await runClaude(claudeBin, [
      'mcp',
      'add',
      DOCS_MCP_SERVER_NAME,
      '--scope',
      'user',
      '-e',
      'ELECTRON_RUN_AS_NODE=1',
      '--',
      process.execPath,
      docsMcpScriptPath(),
    ])
  } catch (err) {
    const msg = ((err as { stderr?: string }).stderr ?? '') + ((err as Error).message ?? '')
    if (!msg.includes('already exists')) throw err
  }
}

// Tools from store apps: one server, so apps never need their own `claude mcp`
// entry. Registered on every launch (no toggle), like vide-docs.
export async function enableAppsMcp(): Promise<void> {
  const claudeBin = await resolveClaudeBinary()
  try { await runClaude(claudeBin, ['mcp', 'remove', APPS_MCP_SERVER_NAME, '--scope', 'user']) } catch { /* not registered */ }
  try {
    await runClaude(claudeBin, [
      'mcp',
      'add',
      APPS_MCP_SERVER_NAME,
      '--scope',
      'user',
      '-e',
      'ELECTRON_RUN_AS_NODE=1',
      '--',
      process.execPath,
      join(__dirname, 'appsMcpServer.js'),
    ])
  } catch (err) {
    const msg = ((err as { stderr?: string }).stderr ?? '') + ((err as Error).message ?? '')
    if (!msg.includes('already exists')) throw err
  }
}

// Web search moved to a Store app: drop the old core `vide-search` entry once
// per machine (marker file), so it stops showing up in Claude Code.
export async function removeLegacySearchMcp(userDataDir: string): Promise<void> {
  const marker = join(userDataDir, '.legacy-vide-search-removed')
  if (existsSync(marker)) return
  const claudeBin = await resolveClaudeBinary()
  try { await runClaude(claudeBin, ['mcp', 'remove', SEARCH_MCP_SERVER_NAME, '--scope', 'user']) } catch { /* not registered */ }
  await writeFile(marker, '')
}

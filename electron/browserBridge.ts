import { BrowserWindow, ipcMain, shell } from 'electron'
import { createServer, IncomingMessage, Server, ServerResponse } from 'http'
import { mkdirSync, writeFileSync, chmodSync, existsSync, unlinkSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import type { BrowserViewManager, MeetInput } from './browserViews'
import { AgentTabs, CLAUDE_TAB_ID, isAgentTabId, subagentTabId, type SessionInfo } from './agentTabs'
import { guardHookResponse } from './browserGuard'
import { VIDE_AGENT_SCRIPT } from './videAgent'

// The Meet's view of an agent tab (VIDE-179). `mainSessionId` is '' for a tab
// no session claimed (a request that carried no instance id).
export interface MeetTab {
  tabId: string
  mainSessionId: string
  ownerInstanceId: string
  label: string
  url: string
  title: string
  // The user took control of the page (Take control): agents wait.
  held: boolean
  // A Claude session's built-in subagent the page is for (its agent_id).
  subagentId?: string
}

// What an agent is doing in a tab, for the Meet tile's caption and cursor.
export interface MeetActivity {
  tabId: string
  action: string
  detail: string
  // Page pixels (the tab is always 1280x800), for a click.
  point?: { x: number; y: number }
}

const ACTIVITY_DETAIL_MAX = 80
// A finished subagent's page stays this long, so its end state is seen.
export const SUBAGENT_TAB_LINGER_MS = 60_000
// The vide-browser tools that act on a page and so take a tabId (browserTools.ts).
const TAB_FREE_TOOLS = new Set(['browser_list_tabs', 'browser_use_tab', 'browser_release_tab', 'browser_open_tab', 'browser_close_tab'])

export const BROWSER_OPEN_EXTERNAL_URL_CHANNEL = 'browser:open-external-url'
const IDLE_SWEEP_INTERVAL_MS = 60_000

// A plain HTTP request over the unix socket, rather than a raw netcat pipe:
// curl closes the connection itself once it gets a response, with no
// close-on-EOF flag to get right across platforms (an earlier `nc`-based
// version hung indefinitely on macOS's builtin nc, which doesn't support the
// `-N`/`-q` flags other nc builds use to close after stdin EOF).
//
// Only web pages go to vIDE: a web address or .html file anywhere in the
// arguments (so `open -a Safari <url>` too). Folders, other files, other apps
// and non-web schemes go on to the real command.
const SHIM_SCRIPT = `#!/bin/sh
# Routes a CLI's browser-open call back into vIDE (see VIDE-7) instead of
# launching the OS's real browser.
name=$(basename "$0")
url=
app=
prev=
for arg in "$@"; do
  case "$prev" in
    -a|-b|-na|-nb|-ga|-gb) app=$arg; prev=; continue ;;
  esac
  prev=$arg
  case "$arg" in
    --args) break ;;
    -R|-t|-e) url=; break ;;
    -*) ;;
    http://*|https://*) url=$arg ;;
    localhost|localhost:*|localhost/*) url="http://$arg" ;;
    *.html|*.htm|*.xhtml)
      if [ -f "$arg" ]; then
        case "$arg" in /*) file=$arg ;; *) file=$PWD/$arg ;; esac
        url="file://$(printf '%s' "$file" | sed 's/%/%25/g; s/ /%20/g; s/#/%23/g; s/?/%3F/g')"
      fi ;;
  esac
done
case "$(printf '%s' "$app" | tr 'A-Z' 'a-z')" in
  ''|*chrom*|*safari*|*firefox*|*edge*|*brave*|*arc|*arc.app|*opera*|*vivaldi*|*thebrowser*) ;;
  *) url= ;;
esac
if [ -z "$url" ]; then
  [ -x "/usr/bin/$name" ] && exec "/usr/bin/$name" "$@"
  echo "$name: not available" >&2
  exit 127
fi
# A sub-agent (videAgent.ts) leaves it to the Claude that started it.
if [ -n "$VIDE_SUB_AGENT" ]; then
  echo "Not opened: sub-agents do not open web pages. Use your vide-browser tools (browser_navigate) to look at it, or put this address in your final message so the parent session can open it: $url" >&2
  exit 1
fi
curl -s --unix-socket "$VIDE_BROWSER_SHIM_SOCK" -H "X-Vide-Window-Id: $VIDE_WINDOW_ID" --data-urlencode "url=$url" http://vide-browser-shim/open >/dev/null 2>&1
`

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
  })
}

// Sends a URL to a window's Browser panel (the renderer opens a tab, or
// reloads the one already showing the same vide-canvas page). Also what
// Bridge's canvas opener calls directly.
export function openUrlInWindow(windowId: number, url: string): void {
  const win = BrowserWindow.fromId(windowId)
  if (win && !win.isDestroyed()) {
    win.webContents.send(BROWSER_OPEN_EXTERNAL_URL_CHANNEL, url)
  } else if (!url.startsWith('vide-canvas:')) {
    // No real window for this id — e.g. the mobile relay's virtual
    // window (id -1), or a window that's since closed. There's no
    // Browser panel to route the URL into, so rather than silently
    // dropping it (stranding a login flow's OAuth redirect with no
    // way to complete), fall back to the OS's default browser. Not a
    // full "route the login URL to the phone" experience — just don't
    // let it disappear. (A canvas URL means nothing outside vIDE.)
    void shell.openExternal(url)
  }
}

export function parseShimRequest(windowIdHeader: string | string[] | undefined, body: string): { windowId: number; url: string } | null {
  const windowId = Number(Array.isArray(windowIdHeader) ? windowIdHeader[0] : windowIdHeader)
  if (!Number.isFinite(windowId)) return null
  const url = new URLSearchParams(body).get('url')
  if (!url) return null
  return { windowId, url }
}

// A string result is sent as plain text, anything else as JSON. `signal` aborts
// when the caller hangs up first.
type ExtraRoute = (windowId: number, body: string, instanceId?: string, signal?: AbortSignal) => Promise<unknown>

// Bridges a CLI subprocess back into vIDE's live main-process state over a
// per-window Unix socket — the only way in, since neither Chromium's
// WebContentsView nor anything else the Browser panel owns exists outside
// this process. Two things ride on it:
//  - Intercepting a CLI subprocess's own `open`/`xdg-open` calls (e.g. a
//    login flow launching an OAuth URL) via shim scripts ahead of the real
//    binaries on PATH, so the URL opens in vIDE's own Browser panel instead
//    of escaping to the OS's default browser (VIDE-7).
//  - Driving a dedicated "Claude" browser tab (navigate/screenshot/click/
//    type/read) for the vide-browser MCP server (VIDE-53), so Claude Code
//    can automate a real page without the separate Claude-in-Chrome
//    extension.
export class BrowserBridge {
  private readonly binDir: string
  readonly socketPath: string
  private server: Server | null = null
  // Which tab each call acts on: its tabId, else what the session took over
  // with browser_use_tab (so it can pick up a page the user already has loaded,
  // e.g. a logged-in scraper target), else the session's default — the
  // dedicated Claude tab, or its own `agent:` tab for a vide-agent sub-agent.
  readonly agentTabs: AgentTabs
  private sweepTimer: NodeJS.Timeout | null = null
  private lingerTimers = new Map<string, NodeJS.Timeout>()
  // A built-in subagent's description, for its tile (claude.ts's SubagentTracker).
  private subagentLabel: (windowId: number, instanceId: string, agentId: string) => string = () => ''

  setSubagentLabeler(labeler: (windowId: number, instanceId: string, agentId: string) => string): void {
    this.subagentLabel = labeler
  }
  // Window-scoped routes other features hang off this same socket (the
  // vide-scripts MCP server's /run-script), so a vIDE-spawned CLI has one
  // way back into its window rather than one socket per feature.
  private readonly extraRoutes = new Map<string, ExtraRoute>()

  registerRoute(url: string, handler: ExtraRoute): void {
    this.extraRoutes.set(url, handler)
  }

  // `sessionInfo` says whether an instance is a vide-agent sub-agent (those get
  // their own tab by default) and which main session it belongs to; main.ts
  // wires it to VideAgents. null: not a vide-agent, so a top-level session.
  constructor(
    userDataDir: string,
    private readonly browserViews: BrowserViewManager,
    private readonly sessionInfo: (windowId: number, instanceId: string) => SessionInfo | null = () => null,
    agentTabs: AgentTabs = new AgentTabs()
  ) {
    this.binDir = join(userDataDir, 'bin')
    this.socketPath = join(userDataDir, 'browser-shim.sock')
    this.agentTabs = agentTabs
    this.browserViews.setAgentTabListener?.((windowId) => this.pushMeetTabs(windowId))
  }

  // --- Meet (VIDE-179) ---

  registerMeetHandlers(): void {
    const winIdOf = (event: Electron.IpcMainInvokeEvent) => BrowserWindow.fromWebContents(event.sender)?.id ?? -1
    ipcMain.handle('meet:list', (event, mainSessionId?: string) => this.meetList(winIdOf(event), mainSessionId))
    ipcMain.handle('meet:watch', (event, tabIds: string[], fps: number) => {
      this.browserViews.watchAgentTabs(winIdOf(event), Array.isArray(tabIds) ? tabIds.filter((t) => typeof t === 'string') : [], Number(fps))
    })
    ipcMain.handle('meet:open-copy', (event, tabId: string) => this.browserViews.openAgentTabCopy(winIdOf(event), tabId))
    ipcMain.handle('meet:set-held', (event, tabId: string, held: boolean) => this.setHeld(winIdOf(event), tabId, !!held))
    ipcMain.on('meet:input', (event, tabId: string, input: MeetInput) => {
      const windowId = winIdOf(event)
      // Only a page the user took control of takes their input.
      if (typeof tabId === 'string' && this.agentTabs.get(windowId, tabId)?.held) this.browserViews.sendUserInput(windowId, tabId, input)
    })
  }

  // Take control / Give back on a Meet tile. Agent calls to a held tab fail
  // with HELD_TAB_MESSAGE until it is given back.
  setHeld(windowId: number, tabId: string, held: boolean): boolean {
    if (!isAgentTabId(tabId) || !this.agentTabs.get(windowId, tabId)) return false
    this.agentTabs.setHeld(windowId, tabId, held)
    if (held) this.browserViews.focusAgentTab(windowId, tabId)
    this.pushMeetTabs(windowId)
    return true
  }

  // PreToolUse hook on Claude's vide-browser tools (claude.ts). A call from a
  // built-in subagent (it carries agent_id) goes to that subagent's own tab,
  // so the parent passes nothing on and each subagent is its own Meet tile.
  // An empty answer leaves the call alone.
  async browserToolHook(windowId: number, instanceId: string | undefined, body: string): Promise<Record<string, unknown>> {
    let event: Record<string, unknown>
    try {
      event = JSON.parse(body)
    } catch {
      return {}
    }
    const agentId = event?.agent_id
    const tool = typeof event?.tool_name === 'string' ? event.tool_name.replace(/^mcp__vide-browser__/, '') : ''
    const input = event?.tool_input && typeof event.tool_input === 'object' ? event.tool_input as Record<string, unknown> : null
    if (!instanceId || typeof agentId !== 'string' || !/^[A-Za-z0-9_-]+$/.test(agentId) || !input) return {}
    if (TAB_FREE_TOOLS.has(tool) || input.tabId) return {}
    const mainSessionId = this.sessionInfo(windowId, instanceId)?.mainSessionId ?? instanceId
    const tabId = subagentTabId(instanceId, agentId)
    clearTimeout(this.lingerTimers.get(tabId))
    try {
      this.agentTabs.ensureSubagent(windowId, instanceId, agentId, this.subagentLabel(windowId, instanceId, agentId), mainSessionId)
    } catch {
      // At the tab limit: the call goes on to the session's own tab.
      return {}
    }
    // Its page is made now, like browser_open_tab's: a registered tab with no
    // page would be pruned by the next request (pruneClosedTabs), and the tile
    // shows from the subagent's first call.
    if (!this.browserViews.hasTab(windowId, tabId)) {
      try {
        await this.browserViews.navigateAgentTab(windowId, tabId, 'about:blank', { isolated: false })
      } catch {
        this.agentTabs.close(windowId, tabId)
        return {}
      }
      this.pushMeetTabs(windowId)
    }
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        updatedInput: { ...input, tabId },
      },
    }
  }

  // A built-in subagent finished: its page stays a minute, then closes and
  // frees its slot. A subagent that is resumed keeps it.
  subagentStopped(windowId: number, instanceId: string, agentId: string): void {
    const tabId = subagentTabId(instanceId, agentId)
    if (!this.agentTabs.get(windowId, tabId)) return
    clearTimeout(this.lingerTimers.get(tabId))
    this.lingerTimers.set(tabId, setTimeout(() => {
      this.lingerTimers.delete(tabId)
      const tab = this.agentTabs.get(windowId, tabId)
      if (!tab || tab.held) return
      this.agentTabs.close(windowId, tabId, 'its subagent finished')
      this.browserViews.closeAgentTab(windowId, tabId)
      this.pushMeetTabs(windowId)
    }, SUBAGENT_TAB_LINGER_MS))
  }

  // The window's agent tabs that have a page, optionally of one main session.
  meetList(windowId: number, mainSessionId?: string): MeetTab[] {
    const tabs: MeetTab[] = []
    for (const tab of this.agentTabs.list(windowId)) {
      if (mainSessionId !== undefined && (tab.mainSessionId ?? '') !== mainSessionId) continue
      const info = this.browserViews.agentTabInfo(windowId, tab.id)
      if (!info) continue
      tabs.push({
        tabId: tab.id,
        mainSessionId: tab.mainSessionId ?? '',
        ownerInstanceId: tab.ownerId ?? '',
        label: tab.label,
        url: info.url,
        title: info.title,
        held: tab.held,
        ...(tab.subagentId ? { subagentId: tab.subagentId } : {}),
      })
    }
    return tabs
  }

  private pushMeetTabs(windowId: number): void {
    const win = BrowserWindow.fromId(windowId)
    if (win && !win.isDestroyed()) win.webContents.send('meet:tabs', this.meetList(windowId))
  }

  // Best effort and cheap: a hint for the tile, never a reason to fail a call.
  private emitActivity(windowId: number, tabId: string, action: string, detail = '', point?: { x: number; y: number }): void {
    if (!isAgentTabId(tabId)) return
    const win = BrowserWindow.fromId(windowId)
    if (!win || win.isDestroyed()) return
    const activity: MeetActivity = {
      tabId, action,
      detail: detail.length > ACTIVITY_DETAIL_MAX ? `${detail.slice(0, ACTIVITY_DETAIL_MAX)}…` : detail,
      ...(point ? { point } : {}),
    }
    win.webContents.send('meet:activity', activity)
  }

  start(): void {
    this.writeShimScripts()
    this.startServer()
    this.sweepTimer = setInterval(() => this.sweepIdleTabs(), IDLE_SWEEP_INTERVAL_MS)
    this.sweepTimer.unref()
  }

  stop(): void {
    if (this.sweepTimer) clearInterval(this.sweepTimer)
    this.sweepTimer = null
    this.lingerTimers.forEach(clearTimeout)
    this.lingerTimers.clear()
    this.server?.close()
    this.server = null
  }

  // A session ended: close the agent tabs it opened.
  closeSessionTabs(windowId: number, instanceId: string): void {
    for (const tabId of this.agentTabs.closeAllOwnedBy(windowId, instanceId)) this.browserViews.closeAgentTab(windowId, tabId)
    this.pushMeetTabs(windowId)
  }

  disposeWindow(windowId: number): void {
    this.agentTabs.disposeWindow(windowId)
  }

  // Closes browser_open_tab tabs nobody has used for a while.
  sweepIdleTabs(): void {
    for (const { windowId, tabId } of this.agentTabs.sweepIdle()) this.browserViews.closeAgentTab(windowId, tabId)
  }

  // Forgets agent tabs whose view is gone (the user closed it in the panel).
  private pruneClosedTabs(windowId: number): void {
    for (const tab of this.agentTabs.list(windowId)) {
      if (!this.browserViews.hasTab(windowId, tab.id)) this.agentTabs.close(windowId, tab.id, 'its page was closed (the page closed itself or crashed)')
    }
  }

  getSpawnEnv(windowId: number): Record<string, string> {
    return {
      PATH: `${this.binDir}:${process.env.PATH ?? ''}`,
      // Exposed separately from PATH because a login shell (`-lic`) re-derives
      // PATH from scratch via path_helper before running the actual command,
      // clobbering whatever we set here — callers that spawn via a login
      // shell need this to re-prepend PATH themselves once that's done.
      VIDE_BROWSER_SHIM_BIN: this.binDir,
      VIDE_WINDOW_ID: String(windowId),
      VIDE_BROWSER_SHIM_SOCK: this.socketPath,
    }
  }

  private writeShimScripts(): void {
    mkdirSync(this.binDir, { recursive: true })
    for (const [name, script] of [['open', SHIM_SCRIPT], ['xdg-open', SHIM_SCRIPT], ['vide-agent', VIDE_AGENT_SCRIPT]]) {
      const path = join(this.binDir, name)
      writeFileSync(path, script)
      chmodSync(path, 0o755)
    }
  }

  private startServer(): void {
    if (existsSync(this.socketPath)) unlinkSync(this.socketPath)
    this.server = createServer(async (req, res) => {
      try {
        await this.handleRequest(req, res)
      } catch (err) {
        res.statusCode = 400
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }))
      }
    })
    this.server.listen(this.socketPath)
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readBody(req)

    if (req.url === '/open') {
      const parsed = parseShimRequest(req.headers['x-vide-window-id'], body)
      if (parsed) openUrlInWindow(parsed.windowId, parsed.url)
      res.end()
      return
    }

    // Every browser-control route below is window-scoped and tab-targeted.
    // The active tab defaults to the dedicated Claude tab but can be switched
    // to any user-open tab via /use-tab, so Claude can continue from a
    // session the user already has loaded (logged-in page, mid-scrape state).
    const windowIdHeader = req.headers['x-vide-window-id']
    const windowId = Number(Array.isArray(windowIdHeader) ? windowIdHeader[0] : windowIdHeader)
    if (!Number.isFinite(windowId)) throw new Error('Missing or invalid X-Vide-Window-Id header')

    // Claude's PreToolUse hook (claude.ts). With no live window (a phone
    // session) there is no vIDE browser to send the agent to, so allow.
    if (req.url === '/guard-command') {
      const win = BrowserWindow.fromId(windowId)
      this.endJson(res, win && !win.isDestroyed() ? guardHookResponse(body) : {})
      return
    }

    // Sent by callers that act on one agent session (claude.ts's hooks, the
    // vide-browser MCP server).
    const instanceHeader = req.headers['x-vide-instance-id']
    const instanceId = (Array.isArray(instanceHeader) ? instanceHeader[0] : instanceHeader) || undefined

    if (req.url === '/browser-tool-hook') {
      this.endJson(res, await this.browserToolHook(windowId, instanceId, body))
      return
    }

    const extraRoute = req.url ? this.extraRoutes.get(req.url) : undefined
    if (extraRoute) {
      const hangUp = new AbortController()
      res.on('close', () => hangUp.abort())
      const result = await extraRoute(windowId, body, instanceId, hangUp.signal)
      if (typeof result === 'string') res.end(result)
      else this.endJson(res, result)
      return
    }

    this.pruneClosedTabs(windowId)
    const session = instanceId ? this.sessionInfo(windowId, instanceId) : null
    const subAgent = session?.isSubAgent ?? false
    // A top-level session is its own main session; no instance id, no group.
    const mainSessionId = session?.mainSessionId ?? instanceId
    const explicitTabId = new URLSearchParams(body).get('tabId') || undefined
    // Resolved once; all handlers below use this rather than hardcoding CLAUDE_TAB_ID.
    const resolveTab = () => this.agentTabs.resolve(windowId, instanceId, explicitTabId)

    if (req.url === '/list-tabs') {
      const tabs = this.browserViews.listUserTabs(windowId)
      this.endJson(res, { tabs, activeTabId: this.agentTabs.target(windowId, instanceId) ?? this.agentTabs.defaultTabId(instanceId) })
      return
    }
    if (req.url === '/use-tab') {
      const id = new URLSearchParams(body).get('id') ?? ''
      if (!id) throw new Error('Missing id')
      if (!this.browserViews.hasTab(windowId, id)) throw new Error(`Tab "${id}" not found — use browser_list_tabs to see available tabs`)
      this.agentTabs.use(windowId, instanceId, id)
      this.endJson(res, { ok: true, activeTabId: id })
      return
    }
    if (req.url === '/release-tab') {
      this.agentTabs.release(windowId, instanceId)
      const activeTabId = this.agentTabs.defaultTabId(instanceId)
      // If the dedicated Claude tab was closed while a user tab was active,
      // silently recreate it so the next tool call doesn't error. (A session's
      // own tab is made on its next navigate.)
      if (activeTabId === CLAUDE_TAB_ID && !this.browserViews.hasTab(windowId, CLAUDE_TAB_ID)) {
        await this.browserViews.navigateClaudeTab(windowId, 'about:blank')
      }
      this.endJson(res, { ok: true, activeTabId })
      return
    }
    if (req.url === '/open-tab') {
      const params = new URLSearchParams(body)
      const label = (params.get('label') ?? '').trim()
      if (!label) throw new Error('Missing label')
      const isolated = params.get('isolated') === '1'
      const tab = this.agentTabs.open(windowId, instanceId, label, isolated, mainSessionId)
      try {
        await this.browserViews.navigateAgentTab(windowId, tab.id, 'about:blank', { isolated })
      } catch (err) {
        this.agentTabs.close(windowId, tab.id)
        throw err
      }
      this.pushMeetTabs(windowId)
      this.endJson(res, { tabId: tab.id })
      return
    }
    if (req.url === '/close-tab') {
      if (!explicitTabId) throw new Error('Missing tabId')
      if (!isAgentTabId(explicitTabId) || !this.agentTabs.get(windowId, explicitTabId)) {
        throw new Error(`Tab "${explicitTabId}" is not a tab from browser_open_tab, so it cannot be closed here`)
      }
      // Throws for a tab the user holds.
      this.agentTabs.resolve(windowId, instanceId, explicitTabId)
      this.agentTabs.close(windowId, explicitTabId, 'browser_close_tab closed it')
      this.browserViews.closeAgentTab(windowId, explicitTabId)
      this.pushMeetTabs(windowId)
      this.endJson(res, { ok: true })
      return
    }

    const tabId = resolveTab()

    if (req.url === '/navigate') {
      const url = new URLSearchParams(body).get('url')
      if (!url) throw new Error('Missing url')
      if (tabId === CLAUDE_TAB_ID) {
        await this.browserViews.navigateClaudeTab(windowId, url)
      } else if (isAgentTabId(tabId)) {
        // A session's own tab is created by its first navigate. A main
        // session's has no label: its tile shows the session's name.
        const tab = this.agentTabs.get(windowId, tabId) ?? this.agentTabs.ensureDefault(windowId, instanceId ?? '', subAgent ? 'Sub-agent' : '', mainSessionId)
        this.emitActivity(windowId, tabId, 'Navigating to', url)
        try {
          await this.browserViews.navigateAgentTab(windowId, tabId, url, { isolated: tab.isolated })
        } catch (err) {
          if (!this.browserViews.hasTab(windowId, tabId)) this.agentTabs.close(windowId, tabId)
          throw err
        }
        this.pushMeetTabs(windowId)
      } else {
        await this.browserViews.navigateUserTab(windowId, tabId, url)
      }
      this.endJson(res, { ok: true })
      return
    }
    if (req.url === '/screenshot') {
      this.emitActivity(windowId, tabId, 'Taking a screenshot')
      const { png, imageSize, viewBounds } = await this.browserViews.captureClaudeTab(windowId, tabId)
      res.setHeader('Content-Type', 'image/png')
      res.setHeader('X-Vide-Image-Size', `${imageSize.width}x${imageSize.height}`)
      res.setHeader('X-Vide-View-Bounds', `${viewBounds.width}x${viewBounds.height}`)
      res.end(png)
      return
    }
    if (req.url === '/click') {
      const params = new URLSearchParams(body)
      const x = Number(params.get('x'))
      const y = Number(params.get('y'))
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Missing or invalid x/y')
      this.emitActivity(windowId, tabId, 'Clicking', `(${Math.round(x)}, ${Math.round(y)})`, { x, y })
      const activeElement = await this.browserViews.clickClaudeTab(windowId, x, y, tabId)
      this.endJson(res, { ok: true, activeElement })
      return
    }
    if (req.url === '/type') {
      const text = new URLSearchParams(body).get('text') ?? ''
      this.emitActivity(windowId, tabId, 'Typing', text)
      await this.browserViews.typeIntoClaudeTab(windowId, text, tabId)
      this.endJson(res, { ok: true })
      return
    }
    if (req.url === '/console-logs') {
      this.endJson(res, { logs: this.browserViews.getClaudeTabConsoleLogs(windowId, tabId) })
      return
    }
    if (req.url === '/read-text') {
      const text = await this.browserViews.readClaudeTabText(windowId, tabId)
      this.endJson(res, { text })
      return
    }
    if (req.url === '/read-html') {
      const html = await this.browserViews.readClaudeTabHtml(windowId, tabId)
      this.endJson(res, { html })
      return
    }
    if (req.url === '/evaluate') {
      const script = new URLSearchParams(body).get('script') ?? ''
      if (!script) throw new Error('Missing script')
      const result = await this.browserViews.evaluateInClaudeTab(windowId, script, tabId)
      this.endJson(res, { result })
      return
    }
    if (req.url === '/wait-for-load') {
      const timeoutMs = Number(new URLSearchParams(body).get('timeout') ?? '10000')
      this.emitActivity(windowId, tabId, 'Waiting for the page to load')
      await this.browserViews.waitForClaudeTabLoad(windowId, timeoutMs, tabId)
      this.endJson(res, { ok: true })
      return
    }
    if (req.url === '/wait-for-selector') {
      const params = new URLSearchParams(body)
      const selector = params.get('selector') ?? ''
      if (!selector) throw new Error('Missing selector')
      const timeoutMs = Number(params.get('timeout') ?? '10000')
      this.emitActivity(windowId, tabId, 'Waiting for', selector)
      await this.browserViews.waitForSelectorInClaudeTab(windowId, selector, timeoutMs, tabId)
      this.endJson(res, { ok: true })
      return
    }
    if (req.url === '/find-element') {
      const params = new URLSearchParams(body)
      const selector = params.get('selector') ?? undefined
      const text = params.get('text') ?? undefined
      const result = await this.browserViews.findElementInClaudeTab(windowId, selector, text, tabId)
      this.endJson(res, result)
      return
    }
    if (req.url === '/get-url') {
      const url = this.browserViews.getClaudeTabUrl(windowId, tabId)
      this.endJson(res, { url })
      return
    }
    if (req.url === '/scroll') {
      const params = new URLSearchParams(body)
      const selector = params.get('selector') ?? undefined
      const x = Number(params.get('x') ?? '0')
      const y = Number(params.get('y') ?? '0')
      this.emitActivity(windowId, tabId, 'Scrolling', selector ?? `by (${x}, ${y})`)
      await this.browserViews.scrollClaudeTab(windowId, x, y, selector, tabId)
      this.endJson(res, { ok: true })
      return
    }
    if (req.url === '/key-press') {
      const key = new URLSearchParams(body).get('key') ?? ''
      if (!key) throw new Error('Missing key')
      this.emitActivity(windowId, tabId, 'Pressing', key)
      await this.browserViews.keyPressInClaudeTab(windowId, key, tabId)
      this.endJson(res, { ok: true })
      return
    }
    if (req.url === '/save-html') {
      const html = await this.browserViews.readClaudeTabHtml(windowId, tabId)
      const savePath = new URLSearchParams(body).get('path') ?? join(tmpdir(), `vide-page-${Date.now()}.html`)
      writeFileSync(savePath, html, 'utf-8')
      this.endJson(res, { path: savePath })
      return
    }
    if (req.url === '/response-body') {
      const urlMatch = new URLSearchParams(body).get('url') ?? ''
      if (!urlMatch) throw new Error('Missing url parameter')
      const result = await this.browserViews.getClaudeTabResponseBody(windowId, urlMatch, tabId)
      this.endJson(res, result)
      return
    }
    if (req.url === '/save-pdf') {
      const pdf = await this.browserViews.getClaudeTabPdf(windowId, tabId)
      const savePath = new URLSearchParams(body).get('path') ?? join(tmpdir(), `vide-page-${Date.now()}.pdf`)
      writeFileSync(savePath, pdf)
      this.endJson(res, { path: savePath })
      return
    }
    if (req.url === '/accessibility-tree') {
      const tree = await this.browserViews.getClaudeTabAccessibilityTree(windowId, tabId)
      this.endJson(res, { tree })
      return
    }
    if (req.url === '/check-certificate') {
      const info = await this.browserViews.checkClaudeTabCertificate(windowId, tabId)
      this.endJson(res, info)
      return
    }
    if (req.url === '/set-extra-headers') {
      const headers = JSON.parse(new URLSearchParams(body).get('headers') ?? '{}') as Record<string, string>
      await this.browserViews.setClaudeTabExtraHeaders(windowId, headers, tabId)
      this.endJson(res, { ok: true })
      return
    }
    if (req.url === '/network-log') {
      const clear = new URLSearchParams(body).get('clear') === '1'
      const log = this.browserViews.getClaudeTabNetworkLog(windowId, tabId)
      if (clear) this.browserViews.clearClaudeTabNetworkLog(windowId, tabId)
      this.endJson(res, { log })
      return
    }

    res.statusCode = 404
    this.endJson(res, { error: `Unknown route: ${req.url}` })
  }

  private endJson(res: ServerResponse, body: unknown): void {
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify(body))
  }
}

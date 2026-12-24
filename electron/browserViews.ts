import { BrowserWindow, WebContentsView, ipcMain, session } from 'electron'
import { X509Certificate } from 'crypto'
import { saveBrowserScreenshot } from './browserScreenshots'
import { readPageInfo } from './browserPageInfo'
import { CLAUDE_TAB_ID, isAgentTabId } from './agentTabs'
import { FrameGate, IDLE_FPS } from './meetFrames'

// Guest pages share this dedicated partition with each other (so cookies/logins
// persist across browser tabs like normal browser tabs would) but NOT with the
// main window's own session. Without this, WebContentsView shares Electron's
// default session with the main window, and Chromium's zoom level is scoped to
// the session rather than the individual webContents — so zooming a guest page
// silently zoomed the entire app UI (sidebar, tabs, everything) in lockstep.
// Created lazily (not at module load) because session.fromPartition requires
// the app to be ready.
export function getBrowserSession(): Electron.Session {
  return session.fromPartition('persist:browser-tabs')
}

const CANVAS_BOARD_COMMANDS = new Set(['zoomIn', 'zoomOut', 'reset', 'fit', 'state', 'embed'])

const MOBILE_USER_AGENT =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'

interface Bounds {
  x: number
  y: number
  width: number
  height: number
}

interface DeviceSize {
  width: number
  height: number
  pixelRatio: number
}

export type BrowserViewEvent =
  | { type: 'did-start-loading' }
  | { type: 'did-stop-loading'; canGoBack: boolean; canGoForward: boolean }
  | { type: 'did-navigate'; url: string; canGoBack: boolean; canGoForward: boolean }
  | { type: 'did-navigate-in-page'; url: string; canGoBack: boolean; canGoForward: boolean }
  | { type: 'page-title-updated'; title: string }
  | { type: 'did-fail-load'; errorDescription: string }
  | { type: 'dom-ready'; webContentsId: number }
  | { type: 'zoom-changed'; level: number }
  // tabId set: main already created the view (a script-opened window that
  // keeps its window.opener link) under that id, and the renderer must use it
  // for the new tab so browserView:create adopts the existing view.
  | { type: 'open-in-new-tab'; url: string; tabId?: string }
  // The page closed itself (window.close(), e.g. an OAuth popup once sign-in
  // completes); the renderer should close the tab.
  | { type: 'closed-by-page' }
  | { type: 'find-requested' }
  | { type: 'find-result'; activeMatchOrdinal: number; matches: number }

export interface NetworkLogEntry {
  requestId: string
  url: string
  method: string
  status: number
  type: string
  startedAt: number
}

export interface CertInfo {
  subject: string
  issuer: string
  validFrom: string
  validTo: string
  isExpired: boolean
  daysUntilExpiry: number
  fingerprint256: string
}

interface AXNode {
  nodeId: string
  ignored?: boolean
  role?: { value: string }
  name?: { value: string }
  value?: { value: string }
  childIds?: string[]
  parentId?: string
}

function formatAccessibilityTree(nodes: AXNode[]): string {
  const byId = new Map(nodes.map((n) => [n.nodeId, n]))
  const root = nodes.find((n) => !n.parentId || !byId.has(n.parentId))
  if (!root) return '(empty tree)'

  const lines: string[] = []
  function visit(node: AXNode, depth: number): void {
    if (node.ignored) return
    const role = node.role?.value ?? ''
    const isStructural = !role || role === 'none' || role === 'presentation' || role === 'generic'
    if (!isStructural) {
      const name = node.name?.value ? ` "${node.name.value}"` : ''
      const val = node.value?.value ? ` = "${node.value.value}"` : ''
      lines.push('  '.repeat(depth) + role + name + val)
    }
    const nextDepth = isStructural ? depth : depth + 1
    for (const childId of node.childIds ?? []) {
      const child = byId.get(childId)
      if (child) visit(child, nextDepth)
    }
  }
  visit(root, 0)
  if (lines.length > 300) {
    lines.splice(300)
    lines.push('... (truncated — use browser_find_element or browser_get_html for deeper inspection)')
  }
  return lines.join('\n')
}

// What every tab's page offers: a WebContentsView for the browser panel's tabs,
// a hidden offscreen BrowserWindow for agent tabs (VIDE-179). An offscreen
// WebContentsView that is never added to a window stays 0x0 and never paints,
// so agent pages get a window of their own that is simply never shown.
interface PageView {
  webContents: Electron.WebContents
  getBounds(): Electron.Rectangle
  setBounds(bounds: Electron.Rectangle): void
  setBackgroundColor(color: string): void
}

interface Entry {
  view: PageView
  attached: boolean
  // Why the page can't be shown, until it starts loading again. Kept here
  // because only a mounted BrowserTab listens for events: a page that fails
  // while its tab is in the background is reported when the tab is shown.
  loadError: string | null
  mobileMode: boolean
  consoleLogs: string[]
  networkLog: NetworkLogEntry[]
  // Agent tabs only (VIDE-179): the frame stream to the Meet.
  frames?: {
    gate: FrameGate
    // The newest paint, kept so a tile that starts watching has a picture at once.
    latest?: Electron.NativeImage
    // Sends `latest` once the rate allows, when a paint came too soon after
    // the last frame: a page that then stops changing still shows its end state.
    trailing?: NodeJS.Timeout
  }
}

// Agent tabs render offscreen at this fixed size, so a page lays out the same
// whatever window the user has and screenshot pixels equal click coordinates.
export const AGENT_PAGE_SIZE = { width: 1280, height: 800 }
const FRAME_JPEG_QUALITY = 70

// One frame of a watched agent tab: a JPEG of the whole 1280x800 page.
export interface MeetFrame {
  tabId: string
  jpeg: Uint8Array
  width: number
  height: number
}

export type MeetTabChange = 'navigated' | 'title' | 'closed'

// A user's input on a Meet tile they took control of, in page pixels.
export type MeetInput =
  | { type: 'mouseDown' | 'mouseUp' | 'mouseMove'; x: number; y: number; button?: 'left' | 'middle' | 'right'; clickCount?: number; modifiers?: string[] }
  | { type: 'mouseWheel'; x: number; y: number; deltaX: number; deltaY: number; modifiers?: string[] }
  | { type: 'keyDown' | 'keyUp' | 'char'; keyCode: string; modifiers?: string[] }
  | { type: 'edit'; command: 'copy' | 'cut' | 'paste' | 'selectAll' | 'undo' | 'redo' }

const EDIT_COMMANDS = new Set(['copy', 'cut', 'paste', 'selectAll', 'undo', 'redo'])
const MOUSE_BUTTONS = new Set(['left', 'middle', 'right'])
const MODIFIERS = new Set(['shift', 'control', 'alt', 'meta', 'isAutoRepeat'])

function pagePoint(input: { x: unknown; y: unknown }): { x: number; y: number } | null {
  const x = Math.round(Number(input.x))
  const y = Math.round(Number(input.y))
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null
}

// CLAUDE_TAB_ID is the reserved browser-view id for the tab the vide-browser
// MCP server (VIDE-53) drives on Claude's behalf — never one of the user's own
// tabs, which are addressed by the path-like ids buildBrowserPath generates.
// Other agents' tabs have `agent:` ids (agentTabs.ts) and are driven the same way.
export { CLAUDE_TAB_ID }
const MAX_CONSOLE_LOGS = 200
const MAX_NETWORK_LOG = 100

// Maps common DOM key names to Electron accelerator-style key codes that
// sendInputEvent expects. Anything not in the map is passed through as-is.
const KEY_ALIASES: Record<string, string> = {
  Enter: 'Return',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  ' ': 'Space',
}
function normalizeKey(key: string): string {
  return KEY_ALIASES[key] ?? key
}

// <webview> was dropped in favor of WebContentsView because Electron's <webview>
// guest never syncs its own window.innerHeight/vh-based layout past the intrinsic
// 300x150 default — confirmed via isolated repro, not fixable from the outside.
// WebContentsView reports its real bounds to the guest correctly, at the cost of
// needing its pixel bounds pushed from the renderer on every resize/pane-move
// instead of it just living in the DOM flex layout.
export class BrowserViewManager {
  private viewsByWindow = new Map<number, Map<string, Entry>>()
  // Told when an agent tab's url/title changes or its view goes away, so the
  // Meet's tab list can be pushed (BrowserBridge owns the tab metadata).
  private agentTabListener: ((winId: number, tabId: string, change: MeetTabChange) => void) | null = null

  setAgentTabListener(listener: (winId: number, tabId: string, change: MeetTabChange) => void): void {
    this.agentTabListener = listener
  }

  registerHandlers(): void {
    ipcMain.handle('browserView:create', (event, id: string, url: string) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      return win ? this.create(win, id, url) : null
    })
    ipcMain.handle('browserView:setBounds', (event, id: string, bounds: Bounds) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      if (win) this.setBounds(win.id, id, bounds)
    })
    ipcMain.handle('browserView:setVisible', (event, id: string, visible: boolean) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      if (win) this.setVisible(win, id, visible)
    })
    ipcMain.handle('browserView:navigate', (event, id: string, url: string) =>
      this.get(this.winIdOf(event), id)?.webContents.loadURL(url)
    )
    ipcMain.handle('browserView:goBack', (event, id: string) =>
      this.get(this.winIdOf(event), id)?.webContents.navigationHistory.goBack()
    )
    ipcMain.handle('browserView:goForward', (event, id: string) =>
      this.get(this.winIdOf(event), id)?.webContents.navigationHistory.goForward()
    )
    ipcMain.handle('browserView:reload', (event, id: string) =>
      this.get(this.winIdOf(event), id)?.webContents.reload()
    )
    // The canvas toolbar's zoom for a board (electron/canvas/web/board.html's
    // window.__videBoard). Only fixed commands, only on a canvas page.
    ipcMain.handle('browserView:canvasBoard', async (event, id: string, command: string) => {
      const view = this.get(this.winIdOf(event), id)
      if (!view || !CANVAS_BOARD_COMMANDS.has(command)) return null
      if (!view.webContents.getURL().startsWith('vide-canvas://')) return null
      return view.webContents
        .executeJavaScript(`window.__videBoard ? window.__videBoard.${command}() : null`, false)
        .catch(() => null)
    })
    ipcMain.handle('browserView:zoomIn', (event, id: string) => {
      const winId = this.winIdOf(event)
      this.setZoom(winId, id, (this.get(winId, id)?.webContents.getZoomLevel() ?? 0) + 1)
    })
    // A still image of the page, shown in its place while a popup covers it
    // (see src/lib/nativeViewCover.ts). null when there's nothing to capture.
    ipcMain.handle('browserView:capture', async (event, id: string) => {
      const view = this.get(this.winIdOf(event), id)
      if (!view) return null
      const image = await view.webContents.capturePage()
      return image.isEmpty() ? null : image.toDataURL()
    })
    // The visible part of the page as a png file, for a Claude session's
    // prompt. null when there's nothing to capture.
    ipcMain.handle('browserView:saveScreenshot', async (event, id: string) => {
      const view = this.get(this.winIdOf(event), id)
      if (!view) return null
      const image = await view.webContents.capturePage()
      return image.isEmpty() ? null : saveBrowserScreenshot(image.toPNG())
    })
    // What the screenshot's details are written from (src/lib/screenshotDetails.ts).
    ipcMain.handle('browserView:pageInfo', async (event, id: string) => {
      const wc = this.get(this.winIdOf(event), id)?.webContents
      return wc ? readPageInfo(wc) : null
    })
    ipcMain.handle('browserView:zoomOut', (event, id: string) => {
      const winId = this.winIdOf(event)
      this.setZoom(winId, id, (this.get(winId, id)?.webContents.getZoomLevel() ?? 0) - 1)
    })
    ipcMain.handle('browserView:zoomReset', (event, id: string) => this.setZoom(this.winIdOf(event), id, 0))
    ipcMain.handle('browserView:setMobileMode', (event, id: string, enabled: boolean, device?: DeviceSize) =>
      this.setMobileMode(this.winIdOf(event), id, enabled, device)
    )
    ipcMain.handle('browserView:clearCache', async (event, id: string) => {
      // The HTTP cache belongs to the shared 'persist:browser-tabs' session, not any
      // one webContents, so this clears it for every browser tab — only the requesting
      // tab gets reloaded to reflect it immediately.
      await getBrowserSession().clearCache()
      this.get(this.winIdOf(event), id)?.webContents.reload()
    })
    ipcMain.handle('browserView:clearCookies', async (event, id: string) => {
      // Same shared-session/single-tab-reload shape as clearCache above.
      await getBrowserSession().clearStorageData({ storages: ['cookies'] })
      this.get(this.winIdOf(event), id)?.webContents.reload()
    })
    ipcMain.handle(
      'browserView:find',
      (event, id: string, text: string, options?: { forward?: boolean; findNext?: boolean }) => {
        if (!text) return
        this.get(this.winIdOf(event), id)?.webContents.findInPage(text, options)
      }
    )
    ipcMain.handle('browserView:stopFind', (event, id: string, refocus = true) => {
      const wc = this.get(this.winIdOf(event), id)?.webContents
      if (!wc) return
      wc.stopFindInPage('clearSelection')
      // The find box lives in the app's own DOM, which holds focus while it is
      // open; on close, hand focus back to the page so Escape lands where the
      // user expects. Not when the box was merely emptied: the user is still
      // typing in it, and refocusing would send the next keystroke to the page.
      if (refocus) wc.focus()
    })
    ipcMain.handle('browserView:destroy', (event, id: string) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      if (win) this.destroy(win, id)
    })
  }

  private winIdOf(event: Electron.IpcMainInvokeEvent): number {
    return BrowserWindow.fromWebContents(event.sender)?.id ?? -1
  }

  private entriesFor(winId: number): Map<string, Entry> {
    let entries = this.viewsByWindow.get(winId)
    if (!entries) {
      entries = new Map()
      this.viewsByWindow.set(winId, entries)
    }
    return entries
  }

  private get(winId: number, id: string): PageView | undefined {
    return this.viewsByWindow.get(winId)?.get(id)?.view
  }

  private create(win: BrowserWindow, id: string, url: string, isolated = false): number | null {
    const entries = this.entriesFor(win.id)
    const existing = entries.get(id)
    if (existing) return existing.view.webContents.id

    // Agent tabs are view-only pages in the Meet: rendered offscreen, never in
    // the window (VIDE-179).
    const offscreen = isAgentTabId(id)
    const webPreferences: Electron.WebPreferences = {
      ...(offscreen ? { offscreen: true } : {}),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // An isolated agent tab gets its own in-memory session (no `persist:`
      // prefix), unique per tab, so its cookies and storage stay separate.
      ...(isolated ? { partition: `vide-agent-${id.replace(/[^A-Za-z0-9_-]/g, '')}` } : { session: getBrowserSession() }),
    }
    const view: PageView = offscreen
      ? new BrowserWindow({ show: false, frame: false, skipTaskbar: true, useContentSize: true, ...AGENT_PAGE_SIZE, webPreferences })
      : new WebContentsView({ webPreferences })
    view.webContents.loadURL(url)
    this.register(win, id, view, offscreen)
    return view.webContents.id
  }

  private register(win: BrowserWindow, id: string, view: PageView, offscreen = false): void {
    // White like any browser, not the app's dark colour: this shows through
    // every page that sets no background of its own, and those pages' default
    // black text on a near-black backdrop reads as a blank page.
    view.setBackgroundColor('#ffffff')
    this.wireEvents(win, id, view)
    if (!offscreen) win.contentView.addChildView(view as WebContentsView)
    const entry: Entry = { view, attached: !offscreen, loadError: null, mobileMode: false, consoleLogs: [], networkLog: [] }
    this.entriesFor(win.id).set(id, entry)
    if (offscreen) this.startFrameStream(win, id, entry)
    if (id === CLAUDE_TAB_ID || isAgentTabId(id)) this.attachNetworkDebugger(win.id, id, view.webContents)
  }

  // A window the page opened itself (window.open, target="_blank"). Chromium
  // builds its webContents and hands us the options; adopting that into a
  // WebContentsView, rather than denying it and loading the url in a fresh
  // view, keeps the window.opener link. OAuth/SSO popups depend on it: the
  // popup posts the result back through window.opener and then calls
  // window.close(). A denied window also makes window.open() return null,
  // which many sign-in pages treat as "popup blocked" (VIDE-18).
  private adoptOpenedWindow(
    win: BrowserWindow,
    openerId: string,
    options: Electron.BrowserWindowConstructorOptions,
    url: string
  ): Electron.WebContents {
    const tabId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
    const view = new WebContentsView(options as Electron.WebContentsViewConstructorOptions)
    this.register(win, tabId, view)
    // Sent as the opener's event (its BrowserTab is the one listening).
    // The view starts at zero bounds until the new tab mounts and pushes
    // real ones; its browserView:create call finds this entry and adopts it.
    this.sendEvent(win, openerId, { type: 'open-in-new-tab', url, tabId })
    return view.webContents
  }

  private sendEvent(win: BrowserWindow, id: string, payload: BrowserViewEvent): void {
    // Agent tabs have no tab in the browser panel to hear it.
    if (isAgentTabId(id)) return
    if (!win.isDestroyed()) win.webContents.send('browserView:event', id, payload)
  }

  private wireEvents(win: BrowserWindow, id: string, view: PageView): void {
    const wc = view.webContents

    // Links/scripts that would normally pop a real OS window (target="_blank",
    // window.open, ctrl/cmd-click) open as a new browser tab in the app's own
    // tab strip instead. The new page's webContents is still created by
    // Chromium (see adoptOpenedWindow) so window.opener keeps working.
    wc.setWindowOpenHandler((details) => {
      // An offscreen agent tab has nowhere to show a second page: it follows
      // the link itself.
      if (isAgentTabId(id)) {
        wc.loadURL(details.url).catch(() => {})
        return { action: 'deny' }
      }
      return {
        action: 'allow',
        // A tab, not a child window: closing the page that opened it must not
        // close it too.
        outlivesOpener: true,
        createWindow: (options) => this.adoptOpenedWindow(win, id, options, details.url),
      }
    })

    // window.close() from the page destroys its webContents. Our own destroy()
    // removes the entry first, so a still-registered view here means the page
    // closed itself: drop it and let the renderer close the tab.
    wc.once('destroyed', () => {
      const entries = this.viewsByWindow.get(win.id)
      const entry = entries?.get(id)
      if (!entry || entry.view !== view) return
      if (entry.attached && !win.isDestroyed()) win.contentView.removeChildView(view as WebContentsView)
      entries!.delete(id)
      this.sendEvent(win, id, { type: 'closed-by-page' })
      this.notifyAgentTab(win.id, id, 'closed')
    })

    wc.on('did-start-loading', () => {
      const entry = this.viewsByWindow.get(win.id)?.get(id)
      if (entry) entry.loadError = null
      this.sendEvent(win, id, { type: 'did-start-loading' })
    })
    wc.on('did-stop-loading', () =>
      this.sendEvent(win, id, {
        type: 'did-stop-loading',
        canGoBack: wc.navigationHistory.canGoBack(),
        canGoForward: wc.navigationHistory.canGoForward(),
      })
    )
    wc.on('did-navigate', (_e, url) => {
      this.sendEvent(win, id, {
        type: 'did-navigate',
        url,
        canGoBack: wc.navigationHistory.canGoBack(),
        canGoForward: wc.navigationHistory.canGoForward(),
      })
      this.notifyAgentTab(win.id, id, 'navigated')
    })
    wc.on('did-navigate-in-page', (_e, url) =>
      this.sendEvent(win, id, {
        type: 'did-navigate-in-page',
        url,
        canGoBack: wc.navigationHistory.canGoBack(),
        canGoForward: wc.navigationHistory.canGoForward(),
      })
    )
    wc.on('page-title-updated', (_e, title) => {
      this.sendEvent(win, id, { type: 'page-title-updated', title })
      this.notifyAgentTab(win.id, id, 'title')
    })
    wc.on('found-in-page', (_e, result) =>
      this.sendEvent(win, id, {
        type: 'find-result',
        activeMatchOrdinal: result.activeMatchOrdinal,
        matches: result.matches,
      })
    )
    // Buffered per-view rather than forwarded live — only the Claude tab's
    // buffer actually gets read (via getClaudeTabConsoleLogs), but wiring it
    // for every view uniformly is simpler than a separate code path just for
    // that one id.
    // Electron 35+ passes one details object; `level` is a string now
    // ('debug' replaces the old numeric 'verbose').
    wc.on('console-message', ({ level, message }) => {
      const entry = this.viewsByWindow.get(win.id)?.get(id)
      if (!entry) return
      entry.consoleLogs.push(`[${level === 'debug' ? 'verbose' : level}] ${message}`)
      if (entry.consoleLogs.length > MAX_CONSOLE_LOGS) entry.consoleLogs.shift()
    })
    wc.on('did-fail-load', (_e, errorCode, errorDescription, _validatedUrl, isMainFrame) => {
      // -3 is ERR_ABORTED, fired on normal navigation interruption (e.g. redirects) — not a real failure
      if (!isMainFrame || errorCode === -3) return
      this.failLoad(win, id, errorDescription)
    })
    // A crashed page leaves only the view's background colour. Show the same
    // error + Retry as a failed load; Retry's reload() starts a new process.
    wc.on('render-process-gone', (_e, details) => {
      if (details.reason === 'clean-exit') return
      this.failLoad(win, id, `The page stopped working (${details.reason}).`)
    })
    wc.on('dom-ready', () => {
      this.sendEvent(win, id, { type: 'dom-ready', webContentsId: wc.id })
      this.sendEvent(win, id, { type: 'zoom-changed', level: wc.getZoomLevel() })
      // Trackpad pinch and Ctrl+scroll are delivered to the guest page as a
      // ctrlKey wheel event. Real browsers preventDefault() it to drive their own
      // page zoom, which also happens to be what stops macOS's system-wide
      // Accessibility Zoom from treating the same gesture as a request to
      // magnify the whole screen. The arbitrary content loaded here won't do
      // that itself, so do it on its behalf.
      wc.executeJavaScript(
        `window.addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault() }, { passive: false, capture: true })`
      ).catch(() => {})
    })

    // Unshifted CmdOrCtrl+=/-/0 zoom just this guest — same "unshifted = scoped to
    // the focused thing" split the editor/terminal use, extended to embedded pages.
    // Shares setZoom() with the browserView:zoomIn/zoomOut/zoomReset IPC handlers
    // (used by the browser tab's own "..." menu) so both paths apply the exact
    // same clamp and always agree on the current level.
    wc.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || input.shift || input.alt) return
      if (!input.meta && !input.control) return

      if (input.key === '=' || input.key === '+') {
        event.preventDefault()
        this.setZoom(win.id, id, wc.getZoomLevel() + 1)
      } else if (input.key === '-' || input.key === '_') {
        event.preventDefault()
        this.setZoom(win.id, id, wc.getZoomLevel() - 1)
      } else if (input.key === '0') {
        event.preventDefault()
        this.setZoom(win.id, id, 0)
      } else if (input.key.toLowerCase() === 'f' && (process.platform === 'darwin' ? input.meta : input.control)) {
        // Only the platform's own find chord: on macOS, Ctrl+F is "cursor
        // forward" in text fields and must reach the page.
        // Keystrokes inside the page never reach the renderer's keydown, so
        // Cmd/Ctrl+F is caught here. Focus moves to the app's DOM first so the
        // find box's input can take it, then the renderer opens the box.
        event.preventDefault()
        win.webContents.focus()
        this.sendEvent(win, id, { type: 'find-requested' })
      } else if (input.key.toLowerCase() === 'r' && (process.platform === 'darwin' ? input.meta : input.control)) {
        // Reload just this page. preventDefault also stops the app menu's
        // Cmd+R "Reload Window" accelerator from reloading the whole window.
        event.preventDefault()
        wc.reload()
      }
    })
  }

  private failLoad(win: BrowserWindow, id: string, errorDescription: string): void {
    const entry = this.viewsByWindow.get(win.id)?.get(id)
    if (!entry) return
    entry.loadError = errorDescription
    this.sendEvent(win, id, { type: 'did-fail-load', errorDescription })
  }

  private setZoom(winId: number, id: string, level: number): void {
    const wc = this.get(winId, id)?.webContents
    if (!wc) return
    const clamped = Math.max(-8, Math.min(9, level))
    wc.setZoomLevel(clamped)
    const win = BrowserWindow.fromId(winId)
    if (win) this.sendEvent(win, id, { type: 'zoom-changed', level: clamped })
  }

  private setMobileMode(winId: number, id: string, enabled: boolean, device?: DeviceSize): void {
    const entry = this.viewsByWindow.get(winId)?.get(id)
    if (!entry) return
    entry.mobileMode = enabled
    const wc = entry.view.webContents
    wc.setUserAgent(enabled ? MOBILE_USER_AGENT : '')
    if (enabled && device) {
      // Overrides what the page's own layout/media-queries see (window.innerWidth,
      // devicePixelRatio) to match a real device — independent of the WebContentsView's
      // actual on-screen bounds, which the renderer sizes/centers separately via
      // setBounds so the guest visually reads as a phone-sized frame, not a full-width
      // desktop page pretending to be mobile.
      wc.enableDeviceEmulation({
        screenPosition: 'mobile',
        screenSize: { width: device.width, height: device.height },
        viewPosition: { x: 0, y: 0 },
        deviceScaleFactor: device.pixelRatio,
        viewSize: { width: device.width, height: device.height },
        scale: 1,
      })
    } else {
      wc.disableDeviceEmulation()
    }
    wc.reload()
  }

  private setBounds(winId: number, id: string, bounds: Bounds): void {
    this.get(winId, id)?.setBounds({
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.round(bounds.width),
      height: Math.round(bounds.height),
    })
  }

  private setVisible(win: BrowserWindow, id: string, visible: boolean): void {
    const entry = this.viewsByWindow.get(win.id)?.get(id)
    if (!entry) return
    if (visible && !entry.attached) {
      win.contentView.addChildView(entry.view as WebContentsView)
      entry.attached = true
      if (entry.loadError) this.sendEvent(win, id, { type: 'did-fail-load', errorDescription: entry.loadError })
    } else if (!visible && entry.attached) {
      win.contentView.removeChildView(entry.view as WebContentsView)
      entry.attached = false
    }
  }

  private destroy(win: BrowserWindow, id: string): void {
    const entry = this.viewsByWindow.get(win.id)?.get(id)
    if (!entry) return
    if (entry.attached) win.contentView.removeChildView(entry.view as WebContentsView)
    if (!entry.view.webContents.isDestroyed()) {
      try { entry.view.webContents.debugger.detach() } catch { /* not attached */ }
      entry.view.webContents.close({ waitForBeforeUnload: false })
    }
    if (entry.view instanceof BrowserWindow && !entry.view.isDestroyed()) entry.view.destroy()
    this.viewsByWindow.get(win.id)?.delete(id)
  }

  // Taps Chromium's Network domain (CDP) for the Claude tab so we can give
  // Claude a real network log without polling or page-side injection. The
  // debugger is per-webContents, so this only captures the Claude tab's
  // traffic — not the user's other browser tabs.
  private attachNetworkDebugger(winId: number, id: string, wc: Electron.WebContents): void {
    try {
      wc.debugger.attach('1.3')
    } catch {
      return
    }
    // Correlates request metadata (method, start time) with the later response
    // event, which only carries the requestId as a key.
    const pending = new Map<string, { url: string; method: string; startedAt: number }>()
    wc.debugger.sendCommand('Network.enable').catch(() => {})
    wc.debugger.on('message', (_event, method, params: Record<string, any>) => {
      if (method === 'Network.requestWillBeSent') {
        pending.set(params.requestId as string, {
          url: params.request.url as string,
          method: params.request.method as string,
          startedAt: Math.round((params.timestamp as number) * 1000),
        })
      } else if (method === 'Network.responseReceived') {
        const req = pending.get(params.requestId as string)
        if (!req) return
        pending.delete(params.requestId as string)
        const entry = this.viewsByWindow.get(winId)?.get(id)
        if (!entry) return
        entry.networkLog.push({
          requestId: params.requestId as string,
          url: req.url,
          method: req.method,
          status: (params.response as { status: number }).status,
          type: params.type as string,
          startedAt: req.startedAt,
        })
        if (entry.networkLog.length > MAX_NETWORK_LOG) entry.networkLog.shift()
      } else if (method === 'Network.loadingFailed') {
        pending.delete(params.requestId as string)
      }
    })
  }

  // --- Claude-controlled tab (VIDE-53) ---
  //
  // Called directly from BrowserBridge inside this same main process (not
  // over IPC — there's no renderer involved in driving this tab), on behalf
  // of the vide-browser MCP server. One tab per vIDE window, at the reserved
  // CLAUDE_TAB_ID, separate from anything the user has open manually — but
  // (unlike two earlier attempts, both of which broke live: a WebContentsView
  // covering the whole app, then one positioned off-screen that broke
  // capturePage) a REAL, visible tab using the exact same WebContentsView +
  // create() path every user-opened browser tab already uses, so it's sized
  // correctly and definitely has a working compositor surface. The one
  // difference from a user tab: on first creation this also tells the
  // renderer to actually open/focus it in the tab strip (browser:open-claude
  // -tab), since there's no user click driving that here.

  async navigateClaudeTab(winId: number, url: string): Promise<void> {
    const win = BrowserWindow.fromId(winId)
    if (!win || win.isDestroyed()) throw new Error(`vIDE window ${winId} not found`)

    const isFirstUse = !this.get(winId, CLAUDE_TAB_ID)
    if (isFirstUse) {
      this.create(win, CLAUDE_TAB_ID, url) // create() already loads `url` on first creation
      win.webContents.send('browser:open-claude-tab', url)
    } else {
      await this.claudeTabWebContents(winId).loadURL(url)
    }
  }

  // Any `agent:` tab is created and driven the same way as the Claude tab:
  // created on its first navigate (or by browser_open_tab, at about:blank). It
  // is an offscreen page (create()), not a tab of the browser panel: the Meet
  // shows it, and the renderer is not told about it here.
  async navigateAgentTab(winId: number, tabId: string, url: string, opts: { isolated?: boolean } = {}): Promise<void> {
    if (tabId === CLAUDE_TAB_ID) return this.navigateClaudeTab(winId, url)
    const win = BrowserWindow.fromId(winId)
    if (!win || win.isDestroyed()) throw new Error(`vIDE window ${winId} not found`)

    if (!this.get(winId, tabId)) {
      this.create(win, tabId, url, opts.isolated)
    } else {
      await this.claudeTabWebContents(winId, tabId).loadURL(url)
    }
  }

  // Closes an agent tab's offscreen view.
  closeAgentTab(winId: number, tabId: string): void {
    const win = BrowserWindow.fromId(winId)
    if (!win || win.isDestroyed() || !this.get(winId, tabId)) return
    this.destroy(win, tabId)
    // destroy() drops the entry first, so the view's own `destroyed` handler
    // stays quiet.
    this.notifyAgentTab(winId, tabId, 'closed')
  }

  private notifyAgentTab(winId: number, tabId: string, change: MeetTabChange): void {
    if (isAgentTabId(tabId)) this.agentTabListener?.(winId, tabId, change)
  }

  // --- Meet frame stream (VIDE-179) ---

  private startFrameStream(win: BrowserWindow, id: string, entry: Entry): void {
    const gate = new FrameGate()
    entry.frames = { gate }
    const wc = entry.view.webContents
    // Unwatched, a tab only trickles frames; capturePage does not need them.
    wc.setFrameRate(IDLE_FPS)
    wc.on('paint', (_e, _dirty, image) => {
      if (!entry.frames) return
      entry.frames.latest = image
      this.flushFrame(win, id, entry)
    })
    wc.once('destroyed', () => clearTimeout(entry.frames?.trailing))
  }

  private flushFrame(win: BrowserWindow, id: string, entry: Entry): void {
    const frames = entry.frames
    if (!frames?.latest || frames.trailing) return
    const now = Date.now()
    if (frames.gate.shouldSend(now)) return this.sendFrame(win, id, frames.latest)
    if (!frames.gate.isWatched) return
    frames.trailing = setTimeout(() => {
      frames.trailing = undefined
      this.flushFrame(win, id, entry)
    }, frames.gate.msUntilNext(now))
  }

  private sendFrame(win: BrowserWindow, tabId: string, image: Electron.NativeImage): void {
    if (win.isDestroyed() || image.isEmpty()) return
    const { width, height } = image.getSize()
    const frame: MeetFrame = { tabId, jpeg: image.toJPEG(FRAME_JPEG_QUALITY), width, height }
    win.webContents.send('meet:frame', frame)
  }

  // The Meet says which tiles it is showing and how fast: frames go out for
  // those only, the rest of the window's agent tabs drop to a trickle.
  watchAgentTabs(winId: number, tabIds: string[], fps: number): void {
    const win = BrowserWindow.fromId(winId)
    for (const [id, entry] of this.viewsByWindow.get(winId) ?? []) {
      const frames = entry.frames
      if (!frames) continue
      const wasWatched = frames.gate.isWatched
      if (tabIds.includes(id)) frames.gate.watch(fps)
      else frames.gate.unwatch()
      if (!entry.view.webContents.isDestroyed()) entry.view.webContents.setFrameRate(frames.gate.paintFps)
      if (!wasWatched && frames.gate.isWatched && frames.latest && win && frames.gate.shouldSend(Date.now())) {
        this.sendFrame(win, id, frames.latest)
      }
    }
  }

  // The agent tab's page and title, for the Meet's tab list.
  agentTabInfo(winId: number, tabId: string): { url: string; title: string } | null {
    const wc = this.get(winId, tabId)?.webContents
    if (!wc || wc.isDestroyed()) return null
    return { url: wc.getURL(), title: wc.getTitle() }
  }

  // The Meet's "open a copy": the agent tab's page as an ordinary tab in the
  // window's browser panel (the same path as a link from a terminal).
  openAgentTabCopy(winId: number, tabId: string): boolean {
    const win = BrowserWindow.fromId(winId)
    const url = this.agentTabInfo(winId, tabId)?.url
    if (!win || win.isDestroyed() || !url || url === 'about:blank') return false
    win.webContents.send('browser:open-external-url', url)
    return true
  }

  private claudeTabWebContents(winId: number, tabId = CLAUDE_TAB_ID): Electron.WebContents {
    const wc = this.get(winId, tabId)?.webContents
    if (!wc) throw new Error(
      tabId === CLAUDE_TAB_ID
        ? 'No Claude-controlled tab open for this window yet — call browser_navigate first'
        : isAgentTabId(tabId)
          ? `Tab "${tabId}" has no page yet — call browser_navigate with this tabId first`
          : `Tab "${tabId}" not found — use browser_list_tabs to see open tabs`
    )
    return wc
  }

  // Diagnostic fields (imageSize/viewBounds, activeElementAfterClick) exist
  // because a live test reported click+type as tool-level "success" with no
  // effect. They paid off: confirmed live that capturePage()'s image comes
  // back at the display's device pixel resolution (2906x2344), exactly 2x
  // the view's own logical bounds (1453x1172, from getBounds() below) —
  // getSize() with no scaleFactor arg returns that SAME device-pixel size,
  // not logical/CSS pixels as first assumed, so the earlier
  // `image.resize(image.getSize())` was resizing an image to its own
  // current size — a total no-op. Resizing to the view's actual bounds is
  // what's needed to make the exported PNG's pixel dimensions match 1:1
  // with what sendInputEvent's x/y coordinates expect.
  async captureClaudeTab(winId: number, tabId = CLAUDE_TAB_ID): Promise<{ png: Buffer; imageSize: { width: number; height: number }; viewBounds: { width: number; height: number } }> {
    const wc = this.claudeTabWebContents(winId, tabId)
    // An offscreen page only has a frame once it has painted.
    if (isAgentTabId(tabId)) wc.invalidate()
    const image = await wc.capturePage()
    const view = this.get(winId, tabId)
    const bounds = view ? view.getBounds() : { width: 0, height: 0 }
    const viewBounds = { width: bounds.width, height: bounds.height }
    const normalized = viewBounds.width > 0 && viewBounds.height > 0 ? image.resize(viewBounds) : image
    const png = normalized.toPNG()
    return { png, imageSize: normalized.getSize(), viewBounds }
  }

  // The page to send input to. An offscreen page has no window to focus, so
  // it is given focus first or key events and insertText would be dropped.
  // Take control (the Meet): the user's own mouse and keys on an agent's
  // offscreen page. Comes from the renderer, so every field is checked.
  sendUserInput(winId: number, tabId: string, input: MeetInput): void {
    if (!isAgentTabId(tabId) || !input || typeof input !== 'object') return
    const wc = this.get(winId, tabId)?.webContents
    if (!wc || wc.isDestroyed()) return
    if (input.type === 'edit') {
      if (EDIT_COMMANDS.has(input.command)) wc[input.command]()
      return
    }
    const modifiers = Array.isArray(input.modifiers) ? input.modifiers.filter((m) => MODIFIERS.has(m)) as Electron.InputEvent['modifiers'] : []
    switch (input.type) {
      case 'keyDown':
      case 'keyUp':
      case 'char': {
        const keyCode: unknown = input.keyCode
        if (typeof keyCode === 'string' && keyCode) wc.sendInputEvent({ type: input.type, keyCode, modifiers })
        return
      }
      case 'mouseWheel': {
        const point = pagePoint(input)
        // Electron's wheel deltas point the other way from the DOM's.
        if (point) wc.sendInputEvent({ type: 'mouseWheel', ...point, deltaX: -(Number(input.deltaX) || 0), deltaY: -(Number(input.deltaY) || 0), canScroll: true, modifiers })
        return
      }
      case 'mouseDown':
      case 'mouseUp':
      case 'mouseMove': {
        const point = pagePoint(input)
        if (!point) return
        const button = MOUSE_BUTTONS.has(input.button ?? '') ? input.button : 'left'
        const clickCount = Number.isInteger(input.clickCount) ? Math.min(3, Math.max(1, input.clickCount!)) : 1
        wc.sendInputEvent({ type: input.type, ...point, button, clickCount, modifiers })
      }
    }
  }

  // The page the user took control of takes keyboard focus.
  focusAgentTab(winId: number, tabId: string): void {
    const wc = this.get(winId, tabId)?.webContents
    if (wc && !wc.isDestroyed()) wc.focus()
  }

  private inputTarget(winId: number, tabId: string): Electron.WebContents {
    const wc = this.claudeTabWebContents(winId, tabId)
    if (isAgentTabId(tabId)) wc.focus()
    return wc
  }

  async clickClaudeTab(winId: number, x: number, y: number, tabId = CLAUDE_TAB_ID): Promise<string> {
    const wc = this.inputTarget(winId, tabId)
    wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
    wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 })
    // sendInputEvent's own effects (including a resulting focus change) are
    // processed asynchronously in the renderer's input pipeline — querying
    // document.activeElement in the very same tick can race ahead of that.
    // Observed live: every click reported "nothing (document.body)"
    // focused regardless of where it landed, including an attempt a
    // subsequent browser_type call proved HAD actually focused something.
    // A short delay lets the click's own effects land first.
    await new Promise((resolve) => setTimeout(resolve, 50))
    try {
      return await wc.executeJavaScript(`(() => {
        const el = document.activeElement
        if (!el || el === document.body) return 'nothing (document.body)'
        let desc = el.tagName
        if (el.id) desc += '#' + el.id
        const type = el.getAttribute && el.getAttribute('type')
        if (type) desc += '[type=' + type + ']'
        return desc
      })()`)
    } catch (err) {
      return `could not inspect: ${err instanceof Error ? err.message : String(err)}`
    }
  }

  async typeIntoClaudeTab(winId: number, text: string, tabId = CLAUDE_TAB_ID): Promise<void> {
    return this.inputTarget(winId, tabId).insertText(text)
  }

  getClaudeTabConsoleLogs(winId: number, tabId = CLAUDE_TAB_ID): string[] {
    return this.viewsByWindow.get(winId)?.get(tabId)?.consoleLogs ?? []
  }

  getClaudeTabUrl(winId: number, tabId = CLAUDE_TAB_ID): string {
    return this.claudeTabWebContents(winId, tabId).getURL()
  }

  async waitForClaudeTabLoad(winId: number, timeoutMs: number, tabId = CLAUDE_TAB_ID): Promise<void> {
    const wc = this.claudeTabWebContents(winId, tabId)
    if (!wc.isLoading()) return
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        wc.removeListener('did-stop-loading', onLoad)
        reject(new Error(`Page did not finish loading within ${timeoutMs}ms`))
      }, timeoutMs)
      function onLoad() {
        clearTimeout(timer)
        resolve()
      }
      wc.once('did-stop-loading', onLoad)
    })
  }

  async waitForSelectorInClaudeTab(winId: number, selector: string, timeoutMs: number, tabId = CLAUDE_TAB_ID): Promise<void> {
    const wc = this.claudeTabWebContents(winId, tabId)
    const start = Date.now()
    while (true) {
      const found: boolean = await wc.executeJavaScript(`!!document.querySelector(${JSON.stringify(selector)})`)
      if (found) return
      if (Date.now() - start >= timeoutMs) throw new Error(`Selector "${selector}" not found within ${timeoutMs}ms`)
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
  }

  async findElementInClaudeTab(
    winId: number,
    selector?: string,
    text?: string,
    tabId = CLAUDE_TAB_ID
  ): Promise<{ x: number; y: number; tag: string; description: string }> {
    const wc = this.claudeTabWebContents(winId, tabId)
    // The page script returns `{ error }` rather than throwing: an exception
    // thrown inside executeJavaScript reaches us only as "Script failed to
    // execute", without its message.
    let result: { x: number; y: number; tag: string; description: string } | { error: string }
    if (selector) {
      result = await wc.executeJavaScript(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)})
        if (!el) return { error: 'Selector not found: ' + ${JSON.stringify(selector)} }
        el.scrollIntoView({ behavior: 'instant', block: 'center' })
        const r = el.getBoundingClientRect()
        if (r.width === 0 && r.height === 0) return { error: 'Element matched but has no size (hidden?): ' + ${JSON.stringify(selector)} }
        const desc = (el.id ? el.tagName + '#' + el.id : el.tagName) + ': ' + (el.textContent?.trim().slice(0, 60) ?? '')
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), tag: el.tagName, description: desc }
      })()`)
    } else if (text) {
      result = await wc.executeJavaScript(`(() => {
        const needle = ${JSON.stringify(text.toLowerCase())}
        // Two-pass: interactive elements win over structural ones so that
        // clicking a label's visible text doesn't land on the <p>/<span>
        // wrapper instead of the associated focusable control.
        const INTERACTIVE = 'a,button,input,select,textarea,label,[role="button"],[role="link"],[role="menuitem"],[role="option"],[role="tab"],[role="checkbox"],[role="radio"]'
        const STRUCTURAL = 'li,td,th,h1,h2,h3,h4,h5,h6,span,p,div'
        const match = (sel) => Array.from(document.querySelectorAll(sel)).find(el => el.textContent?.trim().toLowerCase().includes(needle))
        const el = match(INTERACTIVE) ?? match(STRUCTURAL)
        if (!el) return { error: 'No visible element found containing text: ' + ${JSON.stringify(text)} }
        el.scrollIntoView({ behavior: 'instant', block: 'center' })
        const r = el.getBoundingClientRect()
        if (r.width === 0 && r.height === 0) return { error: 'Element found but not visible' }
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), tag: el.tagName, description: el.tagName + ': ' + (el.textContent?.trim().slice(0, 60) ?? '') }
      })()`)
    } else {
      throw new Error('Provide either selector or text')
    }
    if ('error' in result) throw new Error(result.error)
    return result
  }

  async scrollClaudeTab(winId: number, x: number, y: number, selector?: string, tabId = CLAUDE_TAB_ID): Promise<void> {
    const wc = this.claudeTabWebContents(winId, tabId)
    if (selector) {
      await wc.executeJavaScript(
        `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error('Selector not found: ' + ${JSON.stringify(selector)}); el.scrollIntoView({ behavior: 'instant', block: 'center' }) })()`
      )
    } else {
      await wc.executeJavaScript(`window.scrollBy(${x}, ${y})`)
    }
  }

  async keyPressInClaudeTab(winId: number, key: string, tabId = CLAUDE_TAB_ID): Promise<void> {
    const wc = this.inputTarget(winId, tabId)
    const keyCode = normalizeKey(key)
    wc.sendInputEvent({ type: 'keyDown', keyCode })
    wc.sendInputEvent({ type: 'keyUp', keyCode })
    await new Promise((resolve) => setTimeout(resolve, 50))
  }

  async readClaudeTabText(winId: number, tabId = CLAUDE_TAB_ID): Promise<string> {
    return this.claudeTabWebContents(winId, tabId).executeJavaScript('document.body.innerText')
  }

  async readClaudeTabHtml(winId: number, tabId = CLAUDE_TAB_ID): Promise<string> {
    return this.claudeTabWebContents(winId, tabId).executeJavaScript('document.documentElement.outerHTML')
  }

  async evaluateInClaudeTab(winId: number, script: string, tabId = CLAUDE_TAB_ID): Promise<unknown> {
    return this.claudeTabWebContents(winId, tabId).executeJavaScript(script)
  }

  getClaudeTabNetworkLog(winId: number, tabId = CLAUDE_TAB_ID): NetworkLogEntry[] {
    return this.viewsByWindow.get(winId)?.get(tabId)?.networkLog ?? []
  }

  clearClaudeTabNetworkLog(winId: number, tabId = CLAUDE_TAB_ID): void {
    const entry = this.viewsByWindow.get(winId)?.get(tabId)
    if (entry) entry.networkLog = []
  }

  async getClaudeTabResponseBody(winId: number, urlMatch: string, tabId = CLAUDE_TAB_ID): Promise<{ body: string; base64Encoded: boolean }> {
    const log = this.getClaudeTabNetworkLog(winId, tabId)
    const entry = [...log].reverse().find((e) => e.url.includes(urlMatch))
    if (!entry) throw new Error(`No captured request matching "${urlMatch}" — check browser_get_network_log for available URLs`)
    const wc = this.claudeTabWebContents(winId, tabId)
    try {
      return (await wc.debugger.sendCommand('Network.getResponseBody', { requestId: entry.requestId })) as {
        body: string
        base64Encoded: boolean
      }
    } catch (err) {
      throw new Error(`Could not retrieve body for ${entry.url}: ${err instanceof Error ? err.message : String(err)} (cached responses and streams are not available)`)
    }
  }

  async getClaudeTabPdf(winId: number, tabId = CLAUDE_TAB_ID): Promise<Buffer> {
    return this.claudeTabWebContents(winId, tabId).printToPDF({ printBackground: true })
  }

  async getClaudeTabAccessibilityTree(winId: number, tabId = CLAUDE_TAB_ID): Promise<string> {
    const wc = this.claudeTabWebContents(winId, tabId)
    await wc.debugger.sendCommand('Accessibility.enable')
    const { nodes } = (await wc.debugger.sendCommand('Accessibility.getFullAXTree')) as { nodes: AXNode[] }
    return formatAccessibilityTree(nodes)
  }

  async checkClaudeTabCertificate(winId: number, tabId = CLAUDE_TAB_ID): Promise<CertInfo> {
    const wc = this.claudeTabWebContents(winId, tabId)
    const url = wc.getURL()
    if (!url.startsWith('https://')) throw new Error('Current page is not HTTPS — no certificate to inspect')
    const origin = new URL(url).origin
    const { tableNames } = (await wc.debugger.sendCommand('Network.getCertificate', { origin })) as { tableNames: string[] }
    if (!tableNames?.length) throw new Error('No certificate data available — try navigating to the page first')
    const cert = new X509Certificate(Buffer.from(tableNames[0], 'base64'))
    const now = new Date()
    const validTo = new Date(cert.validTo)
    return {
      subject: cert.subject,
      issuer: cert.issuer,
      validFrom: cert.validFrom,
      validTo: cert.validTo,
      isExpired: validTo < now,
      daysUntilExpiry: Math.floor((validTo.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)),
      fingerprint256: cert.fingerprint256,
    }
  }

  async setClaudeTabExtraHeaders(winId: number, headers: Record<string, string>, tabId = CLAUDE_TAB_ID): Promise<void> {
    await this.claudeTabWebContents(winId, tabId).debugger.sendCommand('Network.setExtraHTTPHeaders', { headers })
  }

  listUserTabs(winId: number): Array<{ id: string; url: string; title: string }> {
    const entries = this.viewsByWindow.get(winId)
    if (!entries) return []
    const result: Array<{ id: string; url: string; title: string }> = []
    for (const [id, entry] of entries) {
      if (id === CLAUDE_TAB_ID || isAgentTabId(id)) continue
      const wc = entry.view.webContents
      // A page that closes itself (window.close()) destroys its webContents
      // without going through destroy(), leaving a stale entry whose
      // webContents is gone — skip it rather than fail the whole listing.
      if (!wc || wc.isDestroyed()) continue
      result.push({ id, url: wc.getURL(), title: wc.getTitle() })
    }
    return result
  }

  hasTab(winId: number, tabId: string): boolean {
    return !!this.viewsByWindow.get(winId)?.has(tabId)
  }

  async navigateUserTab(winId: number, tabId: string, url: string): Promise<void> {
    await this.claudeTabWebContents(winId, tabId).loadURL(url)
  }

  disposeWindow(winId: number): void {
    const entries = this.viewsByWindow.get(winId)
    if (entries) {
      const win = BrowserWindow.fromId(winId)
      for (const [, entry] of entries) {
        if (win && entry.attached) win.contentView.removeChildView(entry.view as WebContentsView)
        if (!entry.view.webContents.isDestroyed()) {
          entry.view.webContents.close({ waitForBeforeUnload: false })
        }
        if (entry.view instanceof BrowserWindow && !entry.view.isDestroyed()) entry.view.destroy()
      }
    }
    this.viewsByWindow.delete(winId)
  }
}

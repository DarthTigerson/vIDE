import { describe, it, expect, beforeEach, vi } from 'vitest'

const { handlers, winsById, fakeSession } = vi.hoisted(() => ({
  handlers: {} as Record<string, (...args: any[]) => void>,
  // The given implementation resolves a bare winId back to a BrowserWindow via
  // BrowserWindow.fromId (needed by disposeWindow/setZoom, which only receive a
  // numeric id, not the ipc event). Real Electron provides this statically;
  // here it's backed by whatever fromWebContents has already seen.
  winsById: new Map<number, any>(),
  fakeSession: { clearCache: vi.fn(() => Promise.resolve()), clearStorageData: vi.fn(() => Promise.resolve()) },
}))

// Simulates capturePage()'s real confirmed-live behavior: both toPNG() and
// getSize() report the display's DEVICE pixel resolution (2x here, matching
// the live 2906x2344 vs. 1453x1172 finding) — resizing to the view's own
// logical bounds (650x400, matching fakeWebContentsView's getBounds below)
// is what should actually happen, since that's what lines up with
// click/type's coordinate space.
function fakeCapturedImage() {
  return {
    getSize: vi.fn(() => ({ width: 1300, height: 800 })),
    toPNG: () => Buffer.from('wrong-unnormalized-2x-png'),
    resize: vi.fn((_opts: { width: number; height: number }) => ({
      toPNG: () => Buffer.from('fake-png'),
      getSize: vi.fn(() => ({ width: 650, height: 400 })),
    })),
  }
}

function fakeWebContentsView() {
  return {
    setBackgroundColor: vi.fn(),
    setBounds: vi.fn(),
    getBounds: vi.fn(() => ({ x: 0, y: 0, width: 650, height: 400 })),
    webContents: {
      id: Math.floor(Math.random() * 100000),
      loadURL: vi.fn(),
      setWindowOpenHandler: vi.fn(),
      on: vi.fn(),
      once: vi.fn(),
      getZoomLevel: vi.fn(() => 0),
      isDestroyed: vi.fn(() => false),
      close: vi.fn(),
      setUserAgent: vi.fn(),
      reload: vi.fn(),
      enableDeviceEmulation: vi.fn(),
      disableDeviceEmulation: vi.fn(),
      capturePage: vi.fn(() => Promise.resolve(fakeCapturedImage())),
      sendInputEvent: vi.fn(),
      insertText: vi.fn(() => Promise.resolve()),
      executeJavaScript: vi.fn((script: string) =>
        Promise.resolve(script.includes('activeElement') ? 'INPUT#test-input' : 'page text')
      ),
    },
  }
}

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...args: any[]) => unknown) => {
      handlers[channel] = fn
    },
  },
  BrowserWindow: {
    fromWebContents: (sender: any) => {
      winsById.set(sender.id, sender)
      return sender
    },
    fromId: (id: number) => winsById.get(id),
  },
  WebContentsView: vi.fn().mockImplementation(function () { return fakeWebContentsView() }),
  session: { fromPartition: vi.fn(() => fakeSession) },
}))

import { BrowserViewManager } from '../browserViews'
import { WebContentsView } from 'electron'

function fakeWin(id: number) {
  return {
    id,
    isDestroyed: () => false,
    webContents: { send: vi.fn() },
    contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
    getContentBounds: vi.fn(() => ({ x: 0, y: 0, width: 1200, height: 800 })),
  }
}

describe('BrowserViewManager multi-window isolation', () => {
  it('creating a view with the same id in two windows produces two independent entries', () => {
    const manager = new BrowserViewManager()
    manager.registerHandlers()
    const winA = fakeWin(1)
    const winB = fakeWin(2)

    const idA = handlers['browserView:create']({ sender: winA }, 'tab-1', 'https://example.com')
    const idB = handlers['browserView:create']({ sender: winB }, 'tab-1', 'https://example.org')

    expect(winA.contentView.addChildView).toHaveBeenCalledTimes(1)
    expect(winB.contentView.addChildView).toHaveBeenCalledTimes(1)
    expect(idA).not.toBe(idB)
  })

  it('disposeWindow destroys only that window\'s views', () => {
    const manager = new BrowserViewManager()
    manager.registerHandlers()
    const winA = fakeWin(1)
    const winB = fakeWin(2)

    handlers['browserView:create']({ sender: winA }, 'tab-1', 'https://example.com')
    handlers['browserView:create']({ sender: winB }, 'tab-1', 'https://example.org')
    manager.disposeWindow(1)

    expect(winA.contentView.removeChildView).toHaveBeenCalledTimes(1)
    expect(winB.contentView.removeChildView).not.toHaveBeenCalled()
  })

  it('disposeWindow still closes webContents when the window is no longer resolvable via fromId (e.g. after its "closed" event has already fired)', () => {
    const manager = new BrowserViewManager()
    manager.registerHandlers()
    const winC = fakeWin(3)

    handlers['browserView:create']({ sender: winC }, 'tab-1', 'https://example.com')
    // Simulate BrowserWindow.fromId no longer being able to resolve the window
    // by the time disposal runs.
    winsById.delete(3)

    manager.disposeWindow(3)

    const created = (WebContentsView as unknown as ReturnType<typeof vi.fn>).mock.results
    const view = created[created.length - 1].value
    expect(view.webContents.close).toHaveBeenCalledWith({ waitForBeforeUnload: false })
    // win is unresolvable, so removeChildView (which needs the win object) can't be called
    expect(winC.contentView.removeChildView).not.toHaveBeenCalled()
  })
})

describe('BrowserViewManager mobile mode', () => {
  const device = { width: 390, height: 844, pixelRatio: 3 }

  it('enabling mobile mode sets a mobile user agent, emulates the device viewport, and reloads', () => {
    const manager = new BrowserViewManager()
    manager.registerHandlers()
    const win = fakeWin(10)

    handlers['browserView:create']({ sender: win }, 'tab-1', 'https://example.com')
    const created = (WebContentsView as unknown as ReturnType<typeof vi.fn>).mock.results
    const view = created[created.length - 1].value

    handlers['browserView:setMobileMode']({ sender: win }, 'tab-1', true, device)

    expect(view.webContents.setUserAgent).toHaveBeenCalledWith(expect.stringContaining('Mobile'))
    expect(view.webContents.enableDeviceEmulation).toHaveBeenCalledWith(
      expect.objectContaining({
        viewSize: { width: 390, height: 844 },
        deviceScaleFactor: 3,
      })
    )
    expect(view.webContents.reload).toHaveBeenCalledTimes(1)
  })

  it('disabling mobile mode resets the user agent, disables emulation, and reloads', () => {
    const manager = new BrowserViewManager()
    manager.registerHandlers()
    const win = fakeWin(11)

    handlers['browserView:create']({ sender: win }, 'tab-1', 'https://example.com')
    const created = (WebContentsView as unknown as ReturnType<typeof vi.fn>).mock.results
    const view = created[created.length - 1].value

    handlers['browserView:setMobileMode']({ sender: win }, 'tab-1', true, device)
    handlers['browserView:setMobileMode']({ sender: win }, 'tab-1', false)

    expect(view.webContents.setUserAgent).toHaveBeenLastCalledWith('')
    expect(view.webContents.disableDeviceEmulation).toHaveBeenCalledTimes(1)
    expect(view.webContents.reload).toHaveBeenCalledTimes(2)
  })
})

describe('BrowserViewManager clear cache', () => {
  it('clears the shared session cache and reloads the requesting tab', async () => {
    const manager = new BrowserViewManager()
    manager.registerHandlers()
    const win = fakeWin(12)

    handlers['browserView:create']({ sender: win }, 'tab-1', 'https://example.com')
    const created = (WebContentsView as unknown as ReturnType<typeof vi.fn>).mock.results
    const view = created[created.length - 1].value

    await handlers['browserView:clearCache']({ sender: win }, 'tab-1')

    expect(fakeSession.clearCache).toHaveBeenCalledTimes(1)
    expect(view.webContents.reload).toHaveBeenCalledTimes(1)
  })

  it('clears the shared session cookies and reloads the requesting tab', async () => {
    const manager = new BrowserViewManager()
    manager.registerHandlers()
    const win = fakeWin(13)

    handlers['browserView:create']({ sender: win }, 'tab-1', 'https://example.com')
    const created = (WebContentsView as unknown as ReturnType<typeof vi.fn>).mock.results
    const view = created[created.length - 1].value

    await handlers['browserView:clearCookies']({ sender: win }, 'tab-1')

    expect(fakeSession.clearStorageData).toHaveBeenCalledTimes(1)
    expect(fakeSession.clearStorageData).toHaveBeenCalledWith({ storages: ['cookies'] })
    expect(view.webContents.reload).toHaveBeenCalledTimes(1)
  })
})

describe('BrowserViewManager Claude-controlled tab (VIDE-53)', () => {
  function lastCreatedView() {
    const created = (WebContentsView as unknown as ReturnType<typeof vi.fn>).mock.results
    return created[created.length - 1].value
  }

  // Third design for this tab, after two that broke live: (1) a
  // WebContentsView attached at the vIDE window's own origin, full window
  // size, took over the entire app and ate all input; (2) the same view
  // positioned off past the window's edge fixed that but broke
  // capturePage() (content entirely outside a window's visible bounds
  // generally never gets a compositor surface). This version is a REAL,
  // visible tab using the exact same WebContentsView + create() path every
  // user-opened browser tab already uses (so it's reliably sized and
  // definitely has a working surface) — the only addition is telling the
  // renderer to open/focus it in the tab strip, since there's no user click
  // driving that here.

  it('navigateClaudeTab creates the tab via the same path as a user tab, and loads the url', async () => {
    const manager = new BrowserViewManager()
    const win = fakeWin(20)
    winsById.set(20, win)

    await manager.navigateClaudeTab(20, 'https://example.com')

    expect(win.contentView.addChildView).toHaveBeenCalledTimes(1)
    const view = lastCreatedView()
    expect(view.webContents.loadURL).toHaveBeenCalledWith('https://example.com')
  })

  it('navigateClaudeTab tells the renderer to open/focus the tab in the strip, only on first use', async () => {
    const manager = new BrowserViewManager()
    const win = fakeWin(30)
    winsById.set(30, win)

    await manager.navigateClaudeTab(30, 'https://example.com')
    await manager.navigateClaudeTab(30, 'https://example.org')

    expect(win.webContents.send).toHaveBeenCalledTimes(1)
    // The url rides along so the renderer can seed the tab's store entry
    // before BrowserTab mounts — otherwise it mounts with an empty url and
    // never registers the native view main just created.
    expect(win.webContents.send).toHaveBeenCalledWith('browser:open-claude-tab', 'https://example.com')
  })

  it('navigateClaudeTab reuses the same tab (attaches only once) on a second call, loading each new url', async () => {
    const manager = new BrowserViewManager()
    const win = fakeWin(21)
    winsById.set(21, win)

    await manager.navigateClaudeTab(21, 'https://example.com')
    const view = lastCreatedView()
    await manager.navigateClaudeTab(21, 'https://example.org')

    expect(lastCreatedView()).toBe(view)
    expect(win.contentView.addChildView).toHaveBeenCalledTimes(1)
    expect(view.webContents.loadURL).toHaveBeenNthCalledWith(1, 'https://example.com')
    expect(view.webContents.loadURL).toHaveBeenNthCalledWith(2, 'https://example.org')
  })

  it('navigateClaudeTab throws for a window that does not exist', async () => {
    const manager = new BrowserViewManager()
    await expect(manager.navigateClaudeTab(999, 'https://example.com')).rejects.toThrow(/999/)
  })

  it('captureClaudeTab returns the resized PNG bytes plus image/view size diagnostics', async () => {
    const manager = new BrowserViewManager()
    const win = fakeWin(22)
    winsById.set(22, win)
    await manager.navigateClaudeTab(22, 'https://example.com')

    const result = await manager.captureClaudeTab(22)

    expect(result.png).toEqual(Buffer.from('fake-png'))
    expect(result.imageSize).toEqual({ width: 650, height: 400 })
    expect(result.viewBounds).toEqual({ width: 650, height: 400 })
  })

  // Regression test: capturePage()'s raw PNG bytes can encode at the
  // display's device pixel resolution (2x+ on Retina) while click/type
  // coordinates are in logical/CSS pixels — without normalizing, a click at
  // coordinates read directly off the screenshot could land roughly (scale
  // factor)x too far right/down. imageSize/viewBounds are surfaced in the
  // tool response specifically so a live mismatch is visible directly
  // instead of inferred.
  it('captureClaudeTab resizes to the logical size before encoding, so screenshot pixels line up with click/type coordinates', async () => {
    const manager = new BrowserViewManager()
    const win = fakeWin(32)
    winsById.set(32, win)
    await manager.navigateClaudeTab(32, 'https://example.com')

    const result = await manager.captureClaudeTab(32)

    const view = lastCreatedView()
    const captured = await (view.webContents.capturePage as ReturnType<typeof vi.fn>).mock.results[0].value
    expect(captured.resize).toHaveBeenCalledWith({ width: 650, height: 400 })
    // Not the raw/unnormalized bytes — must be whatever resize(...) produced
    expect(result.png).toEqual(Buffer.from('fake-png'))
    expect(result.png).not.toEqual(Buffer.from('wrong-unnormalized-2x-png'))
  })

  it('captureClaudeTab throws a clear error when navigate has not been called yet', async () => {
    const manager = new BrowserViewManager()
    await expect(manager.captureClaudeTab(23)).rejects.toThrow(/navigate first/)
  })

  it('clickClaudeTab sends a mouseDown followed by a mouseUp at the given coordinates, then reports the focused element', async () => {
    const manager = new BrowserViewManager()
    const win = fakeWin(24)
    winsById.set(24, win)
    await manager.navigateClaudeTab(24, 'https://example.com')
    const view = lastCreatedView()

    const activeElement = await manager.clickClaudeTab(24, 100, 200)

    expect(view.webContents.sendInputEvent).toHaveBeenNthCalledWith(1, { type: 'mouseDown', x: 100, y: 200, button: 'left', clickCount: 1 })
    expect(view.webContents.sendInputEvent).toHaveBeenNthCalledWith(2, { type: 'mouseUp', x: 100, y: 200, button: 'left', clickCount: 1 })
    expect(activeElement).toBe('INPUT#test-input')
  })

  it('clickClaudeTab reports when the click did not focus anything', async () => {
    const manager = new BrowserViewManager()
    const win = fakeWin(33)
    winsById.set(33, win)
    await manager.navigateClaudeTab(33, 'https://example.com')
    const view = lastCreatedView()
    ;(view.webContents.executeJavaScript as ReturnType<typeof vi.fn>).mockResolvedValueOnce('nothing (document.body)')

    const activeElement = await manager.clickClaudeTab(33, 100, 200)

    expect(activeElement).toBe('nothing (document.body)')
  })

  it('typeIntoClaudeTab calls insertText with the given text', async () => {
    const manager = new BrowserViewManager()
    const win = fakeWin(25)
    winsById.set(25, win)
    await manager.navigateClaudeTab(25, 'https://example.com')
    const view = lastCreatedView()

    await manager.typeIntoClaudeTab(25, 'hello world')

    expect(view.webContents.insertText).toHaveBeenCalledWith('hello world')
  })

  it('getClaudeTabConsoleLogs returns messages captured via the console-message listener', async () => {
    const manager = new BrowserViewManager()
    const win = fakeWin(26)
    winsById.set(26, win)
    await manager.navigateClaudeTab(26, 'https://example.com')
    const view = lastCreatedView()

    const onCalls = (view.webContents.on as ReturnType<typeof vi.fn>).mock.calls
    const consoleHandler = onCalls.find((call: unknown[]) => call[0] === 'console-message')?.[1]
    consoleHandler({ level: 'info', message: 'hello from the page' })
    consoleHandler({ level: 'error', message: 'boom' })

    expect(manager.getClaudeTabConsoleLogs(26)).toEqual(['[info] hello from the page', '[error] boom'])
  })

  it('getClaudeTabConsoleLogs returns an empty array before navigate has ever been called', () => {
    const manager = new BrowserViewManager()
    expect(manager.getClaudeTabConsoleLogs(27)).toEqual([])
  })

  it('readClaudeTabText returns document.body.innerText via executeJavaScript', async () => {
    const manager = new BrowserViewManager()
    const win = fakeWin(28)
    winsById.set(28, win)
    await manager.navigateClaudeTab(28, 'https://example.com')

    const text = await manager.readClaudeTabText(28)

    expect(text).toBe('page text')
  })

  it('keeps the Claude tab independent of a regular user-created tab with a different id', async () => {
    const manager = new BrowserViewManager()
    manager.registerHandlers()
    const win = fakeWin(29)
    winsById.set(29, win)

    handlers['browserView:create']({ sender: win }, 'tab-1', 'https://example.com')
    const userTabView = lastCreatedView()
    await manager.navigateClaudeTab(29, 'https://claude.example.com')
    const claudeTabView = lastCreatedView()

    // Two distinct views were created and both got attached — the user tab via
    // the ipc handler, the Claude tab via navigateClaudeTab
    expect(claudeTabView).not.toBe(userTabView)
    expect(win.contentView.addChildView).toHaveBeenCalledTimes(2)
  })

  it('listUserTabs skips tabs whose webContents is gone instead of throwing', () => {
    const manager = new BrowserViewManager()
    manager.registerHandlers()
    const win = fakeWin(30)
    winsById.set(30, win)

    handlers['browserView:create']({ sender: win }, 'live', 'https://example.com')
    const live = lastCreatedView()
    live.webContents.getURL = vi.fn(() => 'https://example.com/')
    live.webContents.getTitle = vi.fn(() => 'Example')
    handlers['browserView:create']({ sender: win }, 'destroyed', 'https://example.org')
    lastCreatedView().webContents.isDestroyed = vi.fn(() => true)
    handlers['browserView:create']({ sender: win }, 'gone', 'https://example.net')
    ;(lastCreatedView() as any).webContents = undefined

    expect(manager.listUserTabs(30)).toEqual([{ id: 'live', url: 'https://example.com/', title: 'Example' }])
  })
})

describe('BrowserViewManager pages opening new windows (VIDE-18)', () => {
  function lastCreatedView() {
    const created = (WebContentsView as unknown as ReturnType<typeof vi.fn>).mock.results
    return created[created.length - 1].value
  }
  function openHandlerOf(view: any) {
    return view.webContents.setWindowOpenHandler.mock.calls[0][0]
  }
  function destroyedListenerOf(view: any) {
    return view.webContents.once.mock.calls.find((c: any[]) => c[0] === 'destroyed')[1]
  }

  it('allows window.open, adopts the opened webContents into a new tab view, and tells the opener tab', () => {
    const manager = new BrowserViewManager()
    manager.registerHandlers()
    const win = fakeWin(40)
    handlers['browserView:create']({ sender: win }, 'opener', 'https://app.example.com')
    const openerView = lastCreatedView()

    const response = openHandlerOf(openerView)({ url: 'https://idp.example.com/login', disposition: 'new-window' })
    expect(response.action).toBe('allow')
    expect(response.outlivesOpener).toBe(true)

    const options = { webContents: { fake: true }, webPreferences: {} }
    const openedWc = response.createWindow(options)
    const popupView = lastCreatedView()
    expect(vi.mocked(WebContentsView)).toHaveBeenLastCalledWith(options)
    expect(openedWc).toBe(popupView.webContents)
    // Chromium already navigates the opened window; we must not load it again.
    expect(popupView.webContents.loadURL).not.toHaveBeenCalled()

    const [channel, openerId, event] = win.webContents.send.mock.calls.at(-1)! as [string, string, any]
    expect(channel).toBe('browserView:event')
    expect(openerId).toBe('opener')
    expect(event).toMatchObject({ type: 'open-in-new-tab', url: 'https://idp.example.com/login' })
    expect(typeof event.tabId).toBe('string')

    // The renderer's new tab then calls create with that id and gets the
    // already-open view back instead of a fresh one.
    const wcId = handlers['browserView:create']({ sender: win }, event.tabId, 'https://idp.example.com/login')
    expect(wcId).toBe(popupView.webContents.id)
    expect(lastCreatedView()).toBe(popupView)
  })

  it('reports closed-by-page when the page closes itself, but not when the app destroys the tab', () => {
    const manager = new BrowserViewManager()
    manager.registerHandlers()
    const win = fakeWin(41)
    handlers['browserView:create']({ sender: win }, 'a', 'https://a.example.com')
    const viewA = lastCreatedView()
    handlers['browserView:create']({ sender: win }, 'b', 'https://b.example.com')
    const viewB = lastCreatedView()

    destroyedListenerOf(viewA)()
    expect(win.webContents.send).toHaveBeenLastCalledWith('browserView:event', 'a', { type: 'closed-by-page' })
    expect(win.contentView.removeChildView).toHaveBeenCalledWith(viewA)

    win.webContents.send.mockClear()
    handlers['browserView:destroy']({ sender: win }, 'b')
    destroyedListenerOf(viewB)()
    expect(win.webContents.send).not.toHaveBeenCalledWith('browserView:event', 'b', { type: 'closed-by-page' })
  })
})

describe('BrowserViewManager find in page', () => {
  function lastCreatedView() {
    const created = (WebContentsView as unknown as ReturnType<typeof vi.fn>).mock.results
    return created[created.length - 1].value
  }

  function setupFind(winId: number) {
    const manager = new BrowserViewManager()
    manager.registerHandlers()
    const win = fakeWin(winId) as any
    win.webContents.focus = vi.fn()
    winsById.set(winId, win)
    handlers['browserView:create']({ sender: win }, 'tab-1', 'https://example.com')
    const view = lastCreatedView()
    view.webContents.findInPage = vi.fn()
    view.webContents.stopFindInPage = vi.fn()
    view.webContents.focus = vi.fn()
    const listener = (event: string) =>
      view.webContents.on.mock.calls.find((c: any[]) => c[0] === event)![1] as (...a: any[]) => void
    return { win, view, listener }
  }

  it('browserView:find forwards text and options to findInPage and ignores empty text', () => {
    const { win, view } = setupFind(40)
    handlers['browserView:find']({ sender: win }, 'tab-1', 'foo', { forward: false, findNext: true })
    expect(view.webContents.findInPage).toHaveBeenCalledWith('foo', { forward: false, findNext: true })
    handlers['browserView:find']({ sender: win }, 'tab-1', '')
    expect(view.webContents.findInPage).toHaveBeenCalledTimes(1)
  })

  it('browserView:stopFind clears the selection and refocuses the page', () => {
    const { win, view } = setupFind(41)
    handlers['browserView:stopFind']({ sender: win }, 'tab-1')
    expect(view.webContents.stopFindInPage).toHaveBeenCalledWith('clearSelection')
    expect(view.webContents.focus).toHaveBeenCalled()
  })

  it('browserView:stopFind with refocus=false leaves focus in the find box', () => {
    const { win, view } = setupFind(45)
    handlers['browserView:stopFind']({ sender: win }, 'tab-1', false)
    expect(view.webContents.stopFindInPage).toHaveBeenCalledWith('clearSelection')
    expect(view.webContents.focus).not.toHaveBeenCalled()
  })

  it('forwards found-in-page results to the renderer', () => {
    const { win, listener } = setupFind(42)
    listener('found-in-page')({}, { activeMatchOrdinal: 3, matches: 7 })
    expect(win.webContents.send).toHaveBeenCalledWith('browserView:event', 'tab-1', {
      type: 'find-result',
      activeMatchOrdinal: 3,
      matches: 7,
    })
  })

  // The platform's find chord: Cmd on macOS, Ctrl elsewhere.
  const isDarwin = process.platform === 'darwin'
  const findChord = { meta: isDarwin, control: !isDarwin }
  const otherChord = { meta: !isDarwin, control: isDarwin }

  it('Cmd/Ctrl+F inside the page is swallowed and asks the renderer to open find', () => {
    const { win, listener } = setupFind(43)
    const preventDefault = vi.fn()
    listener('before-input-event')({ preventDefault }, { type: 'keyDown', key: 'f', ...findChord, shift: false, alt: false })
    expect(preventDefault).toHaveBeenCalled()
    expect(win.webContents.focus).toHaveBeenCalled()
    expect(win.webContents.send).toHaveBeenCalledWith('browserView:event', 'tab-1', { type: 'find-requested' })
  })

  it('the other platform\'s modifier + F is left to the page (Ctrl+F is cursor-forward on macOS)', () => {
    const { win, listener } = setupFind(46)
    const preventDefault = vi.fn()
    listener('before-input-event')({ preventDefault }, { type: 'keyDown', key: 'f', ...otherChord, shift: false, alt: false })
    expect(preventDefault).not.toHaveBeenCalled()
    expect(win.webContents.send).not.toHaveBeenCalled()
  })

  it('plain F and Cmd+Shift+F are left to the page', () => {
    const { win, listener } = setupFind(44)
    const preventDefault = vi.fn()
    listener('before-input-event')({ preventDefault }, { type: 'keyDown', key: 'f', meta: false, control: false, shift: false, alt: false })
    listener('before-input-event')({ preventDefault }, { type: 'keyDown', key: 'f', ...findChord, shift: true, alt: false })
    expect(preventDefault).not.toHaveBeenCalled()
    expect(win.webContents.send).not.toHaveBeenCalled()
  })
})

describe('BrowserViewManager page failures', () => {
  function setup(winId: number) {
    const manager = new BrowserViewManager()
    manager.registerHandlers()
    const win = fakeWin(winId)
    handlers['browserView:create']({ sender: win }, 'tab-1', 'https://example.com')
    const view = vi.mocked(WebContentsView).mock.results.at(-1)!.value as any
    const fire = (event: string, ...args: any[]) =>
      view.webContents.on.mock.calls.filter((c: any[]) => c[0] === event).forEach((c: any[]) => c[1]({}, ...args))
    const show = (visible: boolean) => handlers['browserView:setVisible']({ sender: win }, 'tab-1', visible)
    const failures = () => win.webContents.send.mock.calls.filter((c: any[]) => c[2]?.type === 'did-fail-load')
    return { fire, show, failures, view }
  }

  it('backs pages with white, so one that sets no background keeps its black text readable', () => {
    expect(setup(69).view.setBackgroundColor).toHaveBeenLastCalledWith('#ffffff')
  })

  it('reports a crashed page as a load failure, but not a clean exit', () => {
    const { fire, failures } = setup(70)
    fire('render-process-gone', { reason: 'clean-exit' })
    expect(failures()).toHaveLength(0)
    fire('render-process-gone', { reason: 'crashed' })
    expect(failures()).toHaveLength(1)
  })

  it('repeats a failure that happened in the background when the tab is shown, until it reloads', () => {
    const { fire, show, failures } = setup(71)
    show(false)
    fire('did-fail-load', -105, 'ERR_NAME_NOT_RESOLVED', 'https://example.com', true)
    show(true)
    expect(failures()).toHaveLength(2)

    show(false)
    fire('did-start-loading')
    show(true)
    expect(failures()).toHaveLength(2)
  })
})

describe('BrowserViewManager agent tabs', () => {
  function lastCreatedView() {
    const created = (WebContentsView as unknown as ReturnType<typeof vi.fn>).mock.results
    return created[created.length - 1].value
  }

  it('navigateAgentTab creates an agent: tab on first use, tells the renderer its id and label, then reuses it', async () => {
    const manager = new BrowserViewManager()
    const win = fakeWin(40)
    winsById.set(40, win)

    await manager.navigateAgentTab(40, 'agent:abc', 'about:blank', { label: 'Checkout' })
    await manager.navigateAgentTab(40, 'agent:abc', 'https://example.com')

    expect(win.contentView.addChildView).toHaveBeenCalledTimes(1)
    expect(win.webContents.send).toHaveBeenCalledTimes(1)
    expect(win.webContents.send).toHaveBeenCalledWith('browser:open-claude-tab', 'about:blank', 'agent:abc', 'Checkout')
    expect(lastCreatedView().webContents.loadURL).toHaveBeenCalledWith('https://example.com')
    expect(manager.hasTab(40, 'agent:abc')).toBe(true)
    expect(manager.listUserTabs(40)).toEqual([])
  })

  it('gives an isolated tab its own in-memory partition and a normal one the shared session', async () => {
    const manager = new BrowserViewManager()
    winsById.set(41, fakeWin(41))
    await manager.navigateAgentTab(41, 'agent:iso', 'about:blank', { isolated: true })
    const isolated = (WebContentsView as any).mock.calls.at(-1)[0].webPreferences
    expect(isolated.partition).toMatch(/^vide-agent-/)
    expect(isolated.partition).not.toContain('persist:')
    expect(isolated.session).toBeUndefined()

    await manager.navigateAgentTab(41, 'agent:plain', 'about:blank')
    const shared = (WebContentsView as any).mock.calls.at(-1)[0].webPreferences
    expect(shared.partition).toBeUndefined()
    expect(shared.session).toBeDefined()
  })

  it('closeAgentTab removes the view and tells the renderer to close the tab', async () => {
    const manager = new BrowserViewManager()
    const win = fakeWin(42)
    winsById.set(42, win)
    await manager.navigateAgentTab(42, 'agent:x', 'about:blank')
    win.webContents.send.mockClear()

    manager.closeAgentTab(42, 'agent:x')

    expect(manager.hasTab(42, 'agent:x')).toBe(false)
    expect(win.contentView.removeChildView).toHaveBeenCalledTimes(1)
    expect(win.webContents.send).toHaveBeenCalledWith('browserView:event', 'agent:x', { type: 'closed-by-page' })
  })
})

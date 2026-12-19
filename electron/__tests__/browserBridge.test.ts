import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { request } from 'http'
import { copyFileSync, mkdtempSync, rmSync, statSync, readFileSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { execFile } from 'child_process'
import { join } from 'path'

const { fromIdMock, openExternalMock } = vi.hoisted(() => ({ fromIdMock: vi.fn(), openExternalMock: vi.fn() }))

vi.mock('electron', () => ({
  BrowserWindow: { fromId: (...args: unknown[]) => fromIdMock(...args) },
  shell: { openExternal: (...args: unknown[]) => openExternalMock(...args) },
}))

import { BrowserBridge, parseShimRequest } from '../browserBridge'
import { CLAUDE_TAB_ID } from '../browserViews'

describe('parseShimRequest', () => {
  it('parses a window-id header and url-encoded body', () => {
    expect(parseShimRequest('7', 'url=https%3A%2F%2Fexample.com%2Flogin')).toEqual({
      windowId: 7,
      url: 'https://example.com/login',
    })
  })

  it('returns null when the window-id header is missing or non-numeric', () => {
    expect(parseShimRequest(undefined, 'url=https://example.com')).toBeNull()
    expect(parseShimRequest('not-a-number', 'url=https://example.com')).toBeNull()
  })

  it('returns null when the body has no url field', () => {
    expect(parseShimRequest('7', '')).toBeNull()
  })
})

interface JsonResponse {
  status: number
  body: string
  headers: Record<string, string | string[] | undefined>
}

function post(socketPath: string, path: string, headers: Record<string, string>, body: string): Promise<JsonResponse> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        socketPath,
        path,
        method: 'POST',
        headers: { ...headers, 'Content-Length': Buffer.byteLength(body) },
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8'), headers: res.headers }))
      }
    )
    req.on('error', reject)
    req.end(body)
  })
}

function postOpen(socketPath: string, windowId: string, url: string): Promise<JsonResponse> {
  return post(socketPath, '/open', { 'X-Vide-Window-Id': windowId }, new URLSearchParams({ url }).toString())
}

function fakeBrowserViews() {
  return {
    navigateClaudeTab: vi.fn(async () => {}),
    captureClaudeTab: vi.fn(async () => ({
      png: Buffer.from('fake-png'),
      imageSize: { width: 650, height: 400 },
      viewBounds: { width: 650, height: 400 },
    })),
    clickClaudeTab: vi.fn(async () => 'INPUT#test-input'),
    typeIntoClaudeTab: vi.fn(async () => {}),
    getClaudeTabConsoleLogs: vi.fn(() => ['[info] hello']),
    readClaudeTabText: vi.fn(async () => 'page text'),
  }
}

describe('BrowserBridge — open-url shim (VIDE-7)', () => {
  let userDataDir: string
  let bridge: BrowserBridge | undefined
  let browserViews: ReturnType<typeof fakeBrowserViews>

  beforeEach(() => {
    userDataDir = mkdtempSync(join(tmpdir(), 'vide-browserbridge-test-'))
    fromIdMock.mockReset()
    openExternalMock.mockReset()
    browserViews = fakeBrowserViews()
  })

  afterEach(() => {
    bridge?.stop()
    bridge = undefined
    rmSync(userDataDir, { recursive: true, force: true })
  })

  it('getSpawnEnv prepends the shim bin dir to PATH and sets the window id + socket path', () => {
    bridge = new BrowserBridge(userDataDir, browserViews as any)
    const env = bridge.getSpawnEnv(3)
    expect(env.PATH.split(':')[0]).toBe(join(userDataDir, 'bin'))
    expect(env.VIDE_WINDOW_ID).toBe('3')
    expect(env.VIDE_BROWSER_SHIM_SOCK).toBe(join(userDataDir, 'browser-shim.sock'))
    expect(env.VIDE_BROWSER_SHIM_BIN).toBe(join(userDataDir, 'bin'))
  })

  it('writes open and xdg-open shim scripts as executable files referencing the socket env var', () => {
    bridge = new BrowserBridge(userDataDir, browserViews as any)
    bridge.start()
    for (const name of ['open', 'xdg-open']) {
      const path = join(userDataDir, 'bin', name)
      const mode = statSync(path).mode
      expect(mode & 0o111).not.toBe(0)
      expect(readFileSync(path, 'utf8')).toContain('VIDE_BROWSER_SHIM_SOCK')
    }
  })

  it('routes an incoming shim request to the right window via IPC', async () => {
    const win = { webContents: { send: vi.fn() }, isDestroyed: () => false }
    fromIdMock.mockReturnValue(win)
    bridge = new BrowserBridge(userDataDir, browserViews as any)
    bridge.start()

    await postOpen(join(userDataDir, 'browser-shim.sock'), '5', 'https://example.com/login')

    expect(fromIdMock).toHaveBeenCalledWith(5)
    expect(win.webContents.send).toHaveBeenCalledWith('browser:open-external-url', 'https://example.com/login')
  })

  // Regression coverage: BrowserWindow.fromId(-1) — the mobile relay's
  // virtual window sentinel, now reachable since claude:spawn wires
  // win=-1 for phone-initiated sessions — returns null just like any
  // other unresolvable window id. There's no Browser panel to route a
  // login URL into for either case, so both must fall back to the OS's
  // default browser instead of silently dropping the URL.
  it('falls back to the OS browser when the window id no longer exists', async () => {
    fromIdMock.mockReturnValue(null)
    bridge = new BrowserBridge(userDataDir, browserViews as any)
    bridge.start()

    await postOpen(join(userDataDir, 'browser-shim.sock'), '99', 'https://example.com')

    expect(fromIdMock).toHaveBeenCalledWith(99)
    expect(openExternalMock).toHaveBeenCalledWith('https://example.com')
  })

  it('falls back to the OS browser for the mobile relay\'s virtual window id (-1)', async () => {
    fromIdMock.mockReturnValue(null)
    bridge = new BrowserBridge(userDataDir, browserViews as any)
    bridge.start()

    await postOpen(join(userDataDir, 'browser-shim.sock'), '-1', 'https://example.com/login')

    expect(fromIdMock).toHaveBeenCalledWith(-1)
    expect(openExternalMock).toHaveBeenCalledWith('https://example.com/login')
  })

  it('falls back to the OS browser when the resolved window has already been destroyed', async () => {
    fromIdMock.mockReturnValue({ webContents: { send: vi.fn() }, isDestroyed: () => true })
    bridge = new BrowserBridge(userDataDir, browserViews as any)
    bridge.start()

    await postOpen(join(userDataDir, 'browser-shim.sock'), '5', 'https://example.com')

    expect(openExternalMock).toHaveBeenCalledWith('https://example.com')
  })

  describe('the open script itself', () => {
    // Run under a name with no /usr/bin counterpart, so anything it hands on
    // to the real command ends in exit 127 instead of opening something.
    async function runOpen(...args: string[]): Promise<{ code: number; url?: string }> {
      const win = { webContents: { send: vi.fn() }, isDestroyed: () => false }
      fromIdMock.mockReturnValue(win)
      bridge = new BrowserBridge(userDataDir, browserViews as any)
      bridge.start()
      const script = join(userDataDir, 'bin', 'vide-test-open')
      copyFileSync(join(userDataDir, 'bin', 'open'), script)
      const env = { ...process.env, ...bridge.getSpawnEnv(5) }
      const code = await new Promise<number>((resolve) =>
        execFile(script, args, { env, cwd: userDataDir }, (err) => resolve(err ? Number(err.code) : 0)))
      return { code, url: win.webContents.send.mock.calls[0]?.[1] }
    }

    it.each([
      [['https://example.com/?a=1&b=2'], 'https://example.com/?a=1&b=2'],
      [['-a', 'Google Chrome', 'https://example.com'], 'https://example.com'],
      [['-na', 'Safari', 'https://example.com'], 'https://example.com'],
      [['localhost:3000'], 'http://localhost:3000'],
    ])('sends %j to vIDE', async (args, url) => {
      expect(await runOpen(...args)).toEqual({ code: 0, url })
    })

    it('opens nothing for a sub-agent, and tells it to pass the address on', async () => {
      vi.stubEnv('VIDE_SUB_AGENT', '1')
      try {
        expect(await runOpen('http://localhost:8765/')).toEqual({ code: 1, url: undefined })
      } finally {
        vi.unstubAllEnvs()
      }
    })

    it('sends a local .html file as a file address', async () => {
      writeFileSync(join(userDataDir, 'my page.html'), '<p>hi</p>')
      const { url } = await runOpen('my page.html')
      expect(url).toMatch(/^file:\/\/\/.*\/my%20page\.html$/)
    })

    it.each([[['.']], [['-a', 'Slack', 'https://example.com']], [['-R', 'a.html']], [['mailto:a@example.com']], [['vscode://file/x']]])(
      'leaves %j to the real command',
      async (args) => {
        expect(await runOpen(...args)).toEqual({ code: 127, url: undefined })
      },
    )
  })

  it('answers the guard hook: deny with a window, no opinion without one', async () => {
    bridge = new BrowserBridge(userDataDir, browserViews as any)
    bridge.start()
    const ask = () =>
      post(join(userDataDir, 'browser-shim.sock'), '/guard-command', { 'X-Vide-Window-Id': '5' },
        JSON.stringify({ cwd: '/p', tool_input: { command: '/usr/bin/open https://example.com' } }))

    fromIdMock.mockReturnValue({ isDestroyed: () => false })
    expect((await ask()).body).toContain('"permissionDecision":"deny"')
    fromIdMock.mockReturnValue(null)
    expect((await ask()).body).toBe('{}')
  })

  it('does not fall back to the OS browser when a live window handled the URL', async () => {
    const win = { webContents: { send: vi.fn() }, isDestroyed: () => false }
    fromIdMock.mockReturnValue(win)
    bridge = new BrowserBridge(userDataDir, browserViews as any)
    bridge.start()

    await postOpen(join(userDataDir, 'browser-shim.sock'), '5', 'https://example.com/login')

    expect(openExternalMock).not.toHaveBeenCalled()
  })
})

describe('BrowserBridge — Claude tab control routes (VIDE-53)', () => {
  let userDataDir: string
  let bridge: BrowserBridge
  let browserViews: ReturnType<typeof fakeBrowserViews>
  let socketPath: string

  beforeEach(() => {
    userDataDir = mkdtempSync(join(tmpdir(), 'vide-browserbridge-test-'))
    fromIdMock.mockReset()
    browserViews = fakeBrowserViews()
    bridge = new BrowserBridge(userDataDir, browserViews as any)
    bridge.start()
    socketPath = join(userDataDir, 'browser-shim.sock')
  })

  afterEach(() => {
    bridge.stop()
    rmSync(userDataDir, { recursive: true, force: true })
  })

  it('/navigate forwards the url to navigateClaudeTab for the requesting window', async () => {
    const res = await post(socketPath, '/navigate', { 'X-Vide-Window-Id': '7' }, new URLSearchParams({ url: 'https://example.com' }).toString())

    expect(browserViews.navigateClaudeTab).toHaveBeenCalledWith(7, 'https://example.com')
    expect(res.status).toBe(200)
    expect(JSON.parse(res.body)).toEqual({ ok: true })
  })

  it('/navigate 400s when the url is missing', async () => {
    const res = await post(socketPath, '/navigate', { 'X-Vide-Window-Id': '7' }, '')
    expect(res.status).toBe(400)
    expect(browserViews.navigateClaudeTab).not.toHaveBeenCalled()
  })

  it('/screenshot returns the captured PNG bytes, with image-size/view-bounds diagnostic headers', async () => {
    const res = await post(socketPath, '/screenshot', { 'X-Vide-Window-Id': '7' }, '')
    expect(browserViews.captureClaudeTab).toHaveBeenCalledWith(7, CLAUDE_TAB_ID)
    expect(res.body).toBe('fake-png')
    expect(res.headers['x-vide-image-size']).toBe('650x400')
    expect(res.headers['x-vide-view-bounds']).toBe('650x400')
  })

  it('/click forwards x and y as numbers and returns the focused element afterward', async () => {
    const res = await post(socketPath, '/click', { 'X-Vide-Window-Id': '7' }, new URLSearchParams({ x: '12', y: '34' }).toString())
    expect(browserViews.clickClaudeTab).toHaveBeenCalledWith(7, 12, 34, CLAUDE_TAB_ID)
    expect(JSON.parse(res.body)).toEqual({ ok: true, activeElement: 'INPUT#test-input' })
  })

  it('/click 400s when x/y are missing or invalid', async () => {
    const res = await post(socketPath, '/click', { 'X-Vide-Window-Id': '7' }, new URLSearchParams({ x: 'nope' }).toString())
    expect(res.status).toBe(400)
    expect(browserViews.clickClaudeTab).not.toHaveBeenCalled()
  })

  it('/type forwards the text', async () => {
    await post(socketPath, '/type', { 'X-Vide-Window-Id': '7' }, new URLSearchParams({ text: 'hello world' }).toString())
    expect(browserViews.typeIntoClaudeTab).toHaveBeenCalledWith(7, 'hello world', CLAUDE_TAB_ID)
  })

  it('/console-logs returns the buffered logs as JSON', async () => {
    const res = await post(socketPath, '/console-logs', { 'X-Vide-Window-Id': '7' }, '')
    expect(browserViews.getClaudeTabConsoleLogs).toHaveBeenCalledWith(7, CLAUDE_TAB_ID)
    expect(JSON.parse(res.body)).toEqual({ logs: ['[info] hello'] })
  })

  it('/read-text returns the page text as JSON', async () => {
    const res = await post(socketPath, '/read-text', { 'X-Vide-Window-Id': '7' }, '')
    expect(browserViews.readClaudeTabText).toHaveBeenCalledWith(7, CLAUDE_TAB_ID)
    expect(JSON.parse(res.body)).toEqual({ text: 'page text' })
  })

  it('400s a control route with a missing or non-numeric window id header', async () => {
    const res = await post(socketPath, '/screenshot', {}, '')
    expect(res.status).toBe(400)
    expect(browserViews.captureClaudeTab).not.toHaveBeenCalled()
  })

  it('404s an unknown route', async () => {
    const res = await post(socketPath, '/not-a-real-route', { 'X-Vide-Window-Id': '7' }, '')
    expect(res.status).toBe(404)
  })

  it('surfaces a rejected browserViews call as a 400 with the error message', async () => {
    browserViews.navigateClaudeTab.mockRejectedValueOnce(new Error('vIDE window 7 not found'))
    const res = await post(socketPath, '/navigate', { 'X-Vide-Window-Id': '7' }, new URLSearchParams({ url: 'https://example.com' }).toString())
    expect(res.status).toBe(400)
    expect(JSON.parse(res.body)).toEqual({ error: 'vIDE window 7 not found' })
  })
})

describe('BrowserBridge.registerRoute', () => {
  let userDataDir: string
  let bridge: BrowserBridge | undefined

  beforeEach(() => { userDataDir = mkdtempSync(join(tmpdir(), 'vide-browserbridge-route-')) })
  afterEach(() => {
    bridge?.stop()
    bridge = undefined
    rmSync(userDataDir, { recursive: true, force: true })
  })

  it('dispatches a registered route with the window id and body, and reports its errors as 400 JSON', async () => {
    bridge = new BrowserBridge(userDataDir, fakeBrowserViews() as any)
    const handler = vi.fn(async (windowId: number, body: string) => {
      if (body === 'id=bad') throw new Error('Script "bad" not found')
      return { text: `ran in ${windowId}` }
    })
    bridge.registerRoute('/run-script', handler)
    bridge.start()
    await new Promise((r) => setTimeout(r, 20))

    const ok = await post(bridge.socketPath, '/run-script', { 'X-Vide-Window-Id': '4' }, 'id=abc')
    expect(ok.status).toBe(200)
    expect(JSON.parse(ok.body)).toEqual({ text: 'ran in 4' })
    expect(handler).toHaveBeenCalledWith(4, 'id=abc', undefined, expect.any(AbortSignal))
    await post(bridge.socketPath, '/run-script', { 'X-Vide-Window-Id': '4', 'X-Vide-Instance-Id': 'inst-1' }, 'id=abc')
    expect(handler).toHaveBeenLastCalledWith(4, 'id=abc', 'inst-1', expect.any(AbortSignal))

    const bad = await post(bridge.socketPath, '/run-script', { 'X-Vide-Window-Id': '4' }, 'id=bad')
    expect(bad.status).toBe(400)
    expect(JSON.parse(bad.body).error).toBe('Script "bad" not found')
  })

  it('sends a string answer as plain text', async () => {
    bridge = new BrowserBridge(userDataDir, fakeBrowserViews() as any)
    bridge.registerRoute('/vide-agent', async () => '-\nhi')
    bridge.start()
    await new Promise((r) => setTimeout(r, 20))
    expect((await post(bridge.socketPath, '/vide-agent', { 'X-Vide-Window-Id': '4' }, '')).body).toBe('-\nhi')
  })
})
